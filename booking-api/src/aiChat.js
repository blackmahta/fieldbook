// Чат-ассистент подбора полей: POST /api/ai-chat.
// Модель (или локальные правила) только понимает диалог и возвращает условия. Поля, слоты и игры достаёт SQL,
// а текст ответа собирает сервер по найденному: так ассистент не может пообещать несуществующий слот.
const express = require('express');
const { ApiError } = require('./errors');
const { rateLimit } = require('./rateLimit');
const { SELECT_GAMES, toGame } = require('./games');
const { searchFields, relaxSuggestions, plural } = require('./aiSearch');
const { TZ, FILTER_KEYS, nowInTz, normalizeFilters, hasAnyFilter, describeFilters, dateLabel } = require('./aiFilters');
const { parseQuery } = require('./nlParser');

const MAX_MESSAGES = 10;
const MAX_CONTENT = 500;
const MAX_FIELDS = 4;      // в ленте чата карточек немного: окно компактное
const MAX_SLOTS = 6;
const MAX_GAMES = 4;

const EMPTY_FILTERS = Object.fromEntries(FILTER_KEYS.map((k) => [k, null]));
const clean = (s, max) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = (s) => ` ${clean(s, MAX_CONTENT).toLowerCase().replace(/ё/g, 'е')} `;

// ---------- понимание реплики локальными правилами ----------

const GAMES_RE = /сбор[а-я]*|набор[а-я]*|игрок|команд[ауеы]|присоедин|партнер|напарник|с кем поиграть|найти игр|открыт[а-я]*\s+игр|подключ/;
// «открытым сбором игроков» не должно читаться как «открытое поле»
const OPEN_GAME_RE = /открыт[а-я]*\s+(сбор[а-я]*|набор[а-я]*|игр[а-я]*)/g;

// Явные сбросы условий: «любой район», «без ограничения по цене», «в любое время»…
const CLEARS = [
  { keys: ['district'], re: /любо[йм]\s+район|в\s+любом\s+месте|не\s+важно\s+где|другие\s+районы|другой\s+район|весь\s+бишкек/ },
  { keys: ['maxPriceKgs'], re: /без\s+огранич[а-я]*\s+по\s+цене|любая\s+цена|цена\s+не\s+важна|не\s+важно\s+(?:по\s+)?цен|без\s+огранич[а-я]*\s+цен/ },
  { keys: ['timeFrom', 'timeTo'], re: /в\s+любое\s+время|любое\s+время|время\s+не\s+важно|не\s+важно\s+(?:во\s+)?врем/ },
  { keys: ['isIndoor'], re: /и\s+крыт[а-я]*\s+и\s+открыт[а-я]*|крыт[а-я]*\s+и\s+открыт[а-я]*|не\s+важно\s+крыт|любой\s+тип|любое\s+покрытие/ },
  { keys: ['format'], re: /любой\s+формат|формат\s+не\s+важен|не\s+важно\s+(?:какой\s+)?формат/ },
  { keys: ['date'], re: /в\s+любой\s+день|на\s+любую\s+дату|ближайш[а-я]*\s+(?:свободн[а-я]*\s+)?(?:дн|дат)|дата\s+не\s+важна/ },
];
const RESET_RE = /новый\s+поиск|начн[уи]\s+(?:сначала|заново)|давай\s+заново|сбрось\s+(?:все|фильтры)|забудь\s+(?:все|предыдущ)/;
const GREETING_RE = /^ ?(привет|здравствуй|добрый|салам|хай|hello|hi )/;
const THANKS_RE = /спасибо|благодар|круто|отлично|супер/;
const HELP_RE = /что\s+(?:ты\s+)?умеешь|чем\s+(?:ты\s+)?(?:можешь\s+)?помочь|помощь|как\s+(?:ты\s+)?работаешь|что\s+можешь/;

function applyClears(filters, text) {
  const t = norm(text);
  const next = { ...filters };
  let cleared = false;
  for (const c of CLEARS) {
    if (c.re.test(t)) { for (const k of c.keys) next[k] = null; cleared = true; }
  }
  return { filters: next, cleared };
}

// Разбирает все реплики пользователя по порядку: позднее перекрывает раннее. Возвращает накопленные условия и намерение.
function understandByRules(userTexts, at) {
  let filters = { ...EMPTY_FILTERS };
  let wantsGames = false;
  let intent = null; // greeting | thanks | help
  userTexts.forEach((text, i) => {
    const t = norm(text);
    const isLast = i === userTexts.length - 1;
    if (RESET_RE.test(t)) { filters = { ...EMPTY_FILTERS }; wantsGames = false; }
    const games = GAMES_RE.test(t);
    if (games) wantsGames = true;
    const parsed = parseQuery(games ? t.replace(OPEN_GAME_RE, ' сбор ') : t, at).filters;
    for (const k of FILTER_KEYS) if (parsed[k] !== null) filters[k] = parsed[k];
    // время: новое «после 20:00» не должно оставлять старое «до 18:00», если окно стало бессмысленным
    if (filters.timeFrom && filters.timeTo && filters.timeTo <= filters.timeFrom) filters.timeTo = null;
    filters = applyClears(filters, text).filters;
    if (isLast && !hasAnyFilter(parsed) && !games) {
      if (HELP_RE.test(t)) intent = 'help';
      else if (THANKS_RE.test(t)) intent = 'thanks';
      else if (GREETING_RE.test(t)) intent = 'greeting';
    }
  });
  return { filters, wantsGames, intent, clarifyingQuestion: null };
}

// ---------- поиск игр ----------

async function searchGames(pool, f) {
  const where = [`g.status = 'open'`, 'g.starts_at > now()',
    '(g.players_total - g.players_have - (SELECT count(*) FROM game_players gp WHERE gp.game_id = g.id)) > 0', `f.sport = 'football'`];
  const params = [0]; // $1 = гость (SELECT_GAMES)
  const tz = `'${TZ}'`; // константа из кода, не ввод пользователя
  const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (f.district) add('(f.district = ? OR f.area = ?)', f.district);
  if (f.isIndoor !== null) add('f.is_indoor = ?', f.isIndoor);
  if (f.format) add('g.format = ?', Number(f.format.split('x')[0]));
  if (f.date) add(`(g.starts_at AT TIME ZONE ${tz})::date = ?::date`, f.date);
  if (f.timeFrom) add(`(g.starts_at AT TIME ZONE ${tz})::time >= ?::time`, f.timeFrom);
  if (f.timeTo) add(`(g.ends_at AT TIME ZONE ${tz})::time <= ?::time`, f.timeTo);
  const sql = `${SELECT_GAMES}
     WHERE ${where.join(' AND ')} ORDER BY g.starts_at, g.id LIMIT ${MAX_GAMES + 1}`;
  const { rows } = await pool.query(sql, params);
  const viewer = { id: 0, role: null };
  return rows.map((r) => {
    const g = toGame(r, viewer);
    // контакт гостю не отдаётся; в карточку чата нужны только публичные поля
    return {
      id: g.id, fieldId: g.field.id, fieldName: g.field.name, district: g.field.district,
      startsAt: g.startsAt, endsAt: g.endsAt, formatLabel: g.formatLabel, levelLabel: g.levelLabel,
      spotsLeft: g.spotsLeft, playersTotal: g.playersTotal, playersCount: g.playersCount, pricePerPlayer: g.pricePerPlayer,
    };
  });
}

// ---------- текст ответа (факты из базы) ----------

const QUESTION = 'Подскажу! В каком районе Бишкека играете (например, Асанбай, Джал, Восток-5, Центр), на какое время и в каком формате (5×5, 6×6, 7×7)? Можно и бюджет, и крытое или открытое поле.';
const HELP = 'Я подбираю футбольные поля и свободное время в Бишкеке и могу показать открытые игры, куда не хватает игроков. Напишите, например: «крытое поле 6×6 в Асанбае сегодня вечером до 3000 сом». Условия можно уточнять следующими сообщениями.';

// Какие подсказки предложить, если поиск слишком широкий
function missingHint(f) {
  const miss = [];
  if (!f.district) miss.push('район');
  if (!f.date && !f.timeFrom && !f.timeTo) miss.push('время');
  if (!f.format) miss.push('формат');
  return miss;
}

const RELAX_MESSAGES = {
  'Без ограничения по цене': 'без ограничения по цене',
  'В любое время': 'в любое время',
  'Другие районы': 'в любом районе',
  'Крытые и открытые': 'и крытые и открытые',
  'Любой формат': 'любой формат',
  'Ближайшие свободные дни': 'в любой день',
};

function aiChatRouter(pool, { llm, rateLimit: limit, now: clock = () => new Date() } = {}) {
  const router = express.Router();
  const limiter = limit && limit.max ? rateLimit(limit) : null;

  function parseMessages(body) {
    const raw = body && body.messages;
    if (!Array.isArray(raw) || raw.length === 0) throw new ApiError(400, 'validation_error', 'messages: нужен непустой массив сообщений');
    const messages = raw.slice(-MAX_MESSAGES).map((m) => {
      if (!m || typeof m !== 'object' || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string') {
        throw new ApiError(400, 'validation_error', 'messages[]: {role: "user"|"assistant", content: строка}');
      }
      return { role: m.role, content: clean(m.content, MAX_CONTENT) };
    });
    if (messages[messages.length - 1].role !== 'user' || !messages[messages.length - 1].content) {
      throw new ApiError(400, 'validation_error', 'Последнее сообщение должно быть от пользователя и не пустым');
    }
    // Реплики ассистента с клиента не доверенные и для понимания не нужны: условия берутся только из слов пользователя
    return messages.filter((m) => m.role === 'user' && m.content);
  }

  // LLM, если есть; при сбое или пустом итоге локальные правила
  async function understand(userTexts, at) {
    const now = nowInTz(at);
    const rules = understandByRules(userTexts, at);
    if (llm) {
      try {
        const { raw } = await llm(userTexts, at);
        let filters = normalizeFilters(raw, now);
        const last = userTexts[userTexts.length - 1];
        const lastIsFresh = RESET_RE.test(norm(last));
        if (lastIsFresh) filters = { ...EMPTY_FILTERS, ...normalizeFilters(raw, now) };
        filters = applyClears(filters, last).filters;
        const q = typeof raw.clarifyingQuestion === 'string' ? clean(raw.clarifyingQuestion, 300) : '';
        // LLM ничего не извлёк, а правила смогли: берём правила (LLM мог отвечать невпопад)
        if (!hasAnyFilter(filters) && hasAnyFilter(rules.filters)) return { ...rules, source: 'rules' };
        return { filters, wantsGames: raw.wantsGames === true || rules.wantsGames, intent: rules.intent, clarifyingQuestion: q || null, source: 'llm' };
      } catch (err) {
        console.warn('AI-чат: LLM недоступен, работает локальная логика:', err.message);
      }
    }
    return { ...rules, source: 'rules' };
  }

  // POST /api/ai-chat { messages: [{role, content}, ...] }
  router.post('/', (req, res, next) => (limiter ? limiter(req, res, next) : next()), async (req, res) => {
    const userTexts = parseMessages(req.body).map((m) => m.content);
    if (userTexts.length === 0) throw new ApiError(400, 'validation_error', 'Нет сообщений пользователя');
    const at = clock();
    const now = nowInTz(at);
    const u = await understand(userTexts, at);
    const { filters } = u;

    const out = { reply: '', needsClarification: false, filters, matchedFields: [], matchedGames: [], suggestions: [], source: u.source, usedDate: null };
    const chip = (label, message) => ({ label, message: message || label });

    // 1) Разговорные реплики
    if (u.intent === 'help' || u.intent === 'thanks' || (!hasAnyFilter(filters) && !u.wantsGames)) {
      if (u.intent === 'help') out.reply = HELP;
      else if (u.intent === 'thanks') out.reply = 'Пожалуйста! Если нужно подобрать ещё поле или время, пишите.';
      else {
        out.reply = (u.intent === 'greeting' ? 'Привет! ' : '') + (u.clarifyingQuestion || QUESTION);
        out.needsClarification = true;
      }
      out.suggestions = [chip('Крытое поле сегодня вечером', 'Крытое поле сегодня вечером'), chip('Открытые игры', 'Подбери открытые игры'), chip('Что ты умеешь?')];
      return res.json(out);
    }

    // 2) Открытые игры
    if (u.wantsGames) {
      const games = await searchGames(pool, filters);
      out.matchedGames = games.slice(0, MAX_GAMES);
      const more = games.length > MAX_GAMES;
      if (games.length) {
        out.reply = `Нашёл ${more ? 'несколько открытых игр' : `${games.length} ${plural(games.length, 'открытую игру', 'открытые игры', 'открытых игр')}`}`
          + `${hasAnyFilter(filters) ? ` (${describeFilters(filters, now).replace(/^Ищу: /, '').replace(/\.$/, '')})` : ''}. Свободные места можно занять по кнопке.`;
        out.suggestions = [chip('Показать свободные поля', 'покажи свободные поля')];
      } else {
        out.reply = 'Подходящих открытых игр пока нет. Могу показать свободные поля, чтобы вы собрали команду сами.';
        out.suggestions = [chip('Показать свободные поля', 'покажи свободные поля')];
        if (hasAnyFilter(filters)) out.suggestions.unshift(chip('Любой район', 'в любом районе'));
      }
      return res.json(out);
    }

    // 3) Поля и слоты
    const found = await searchFields(pool, filters);
    out.usedDate = found.usedDate;
    out.matchedFields = found.fields.slice(0, MAX_FIELDS).map((f) => ({
      id: f.id, name: f.name, sportCode: f.sportCode, district: f.district, area: f.area, address: f.address, isIndoor: f.isIndoor, formats: f.formats,
      pricePerHour: f.pricePerHour, minPrice: f.minPrice, photoUrl: f.photoUrl || null,
      slotsTotal: f.slotsTotal, slots: f.slots.slice(0, MAX_SLOTS),
    }));
    out.total = { fields: found.fieldsTotal, slots: found.slotsTotal };

    // Условия в скобках без даты: дата уже названа рядом («на сегодня»)
    const cond = describeFilters({ ...filters, date: found.fieldsTotal > 0 ? null : filters.date }, now).replace(/^Ищу: /, '').replace(/\.$/, '');
    if (found.fieldsTotal > 0) {
      let reply = `Нашёл ${found.fieldsTotal} ${plural(found.fieldsTotal, 'поле', 'поля', 'полей')}`
        + `${found.usedDate ? ` на ${dateLabel(found.usedDate, now)}` : ''}${hasAnyFilter({ ...filters, date: null }) ? ` (${cond})` : ''}.`;
      if (!filters.date && found.usedDate && found.usedDate !== now.date) reply += ' Сегодня подходящих слотов нет, показал ближайший день.';
      const miss = missingHint(filters);
      const nCond = FILTER_KEYS.filter((k) => filters[k] !== null).length;
      if (nCond <= 1 && miss.length) {
        reply += ` Чтобы сузить выбор, подскажите ${miss.join(', ')}.`;
        out.needsClarification = true;
      } else if (u.clarifyingQuestion) {
        reply += ` ${u.clarifyingQuestion}`;
      }
      out.reply = reply;
      out.suggestions = [chip('Открытые игры', 'Подбери открытые игры')];
      if (filters.isIndoor === null) out.suggestions.unshift(chip('Только крытые', 'только крытое'));
    } else {
      const sug = await relaxSuggestions(pool, filters);
      out.reply = `По условиям «${cond}» свободных слотов нет.${sug.length ? ' Могу ослабить одно из условий:' : ' Попробуйте изменить район, время или бюджет.'}`;
      out.suggestions = sug.map((s) => chip(`${s.label}: ${s.fields} ${plural(s.fields, 'поле', 'поля', 'полей')}`, RELAX_MESSAGES[s.label] || s.label));
      out.needsClarification = true;
    }
    return res.json(out);
  });

  return router;
}

module.exports = { aiChatRouter, understandByRules, searchGames };
