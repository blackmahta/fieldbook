// Локальный разбор запроса на русском без ИИ: ключевые слова и регулярные выражения.
// Работает, когда нет ключа LLM или LLM не ответил. Понимает район, крытость, формат, дату, время и цену.
// Важно: в JS \b и \w не работают с кириллицей, поэтому границы слов заданы через L и R.
const { MONTHS, addDays, findArea, lower, nowInTz, normalizeFilters, describeFilters } = require('./aiFilters');

const L = '(?<![а-я])'; // слева не буква
const R = '(?![а-я])';  // справа не буква
const re = (src, flags = '') => new RegExp(src, flags);

const WEEKDAYS = [
  { day: 1, re: re(`${L}понедельник[а-я]*`) },
  { day: 2, re: re(`${L}вторник[а-я]*`) },
  { day: 3, re: re(`${L}сред[ауе]${R}`) },
  { day: 4, re: re(`${L}четверг[а-я]*`) },
  { day: 5, re: re(`${L}пятниц[а-я]*`) },
  { day: 6, re: re(`${L}суббот[а-я]*`) },
  { day: 0, re: re(`${L}воскресен[а-я]*`) },
];

// Ближайший день недели (0 = воскресенье), считая и сегодняшний
const nextWeekday = (now, target) => addDays(now.date, (target - now.weekday + 7) % 7);

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (h, m = 0) => `${pad(h)}:${pad(m)}`;
const validTime = (h, m = 0) => h >= 0 && h <= 23 && m >= 0 && m <= 59;
const toNum = (s) => Number(String(s).replace(',', '.'));

// Вырезает из строки первое совпадение (заменяет пробелом), чтобы разные правила не читали один фрагмент дважды
function take(state, regex) {
  const m = state.text.match(regex);
  if (m) state.text = state.text.replace(m[0], ' ');
  return m;
}

const THOUSAND = `(?:тыс(?:яч[а-я]*)?\\.?|т\\.?\\s?р\\.?|k|к)${R}`;
const CURRENCY = `(?:сом[а-я]*|kgs|с)${R}`;
const NUM = '\\d+(?:[.,]\\d+)?';

function parseQuery(query, at = new Date()) {
  const now = nowInTz(at);
  const raw = {};
  const state = { text: ` ${lower(query).replace(/(\d)\s*[×х]\s*(\d)/g, '$1x$2').replace(/×/g, 'x').replace(/\s+/g, ' ')} ` };
  const has = (regex) => regex.test(state.text);
  let m;

  // --- крытость (сначала «открыт», потому что «крыт» есть внутри «открытое») ---
  if (has(re(`${L}открыт|на улиц|уличн|на свежем`))) raw.isIndoor = false;
  else if (has(re(`${L}крыт|манеж|в помещени|под крыш|${L}зал[еау]?${R}`))) raw.isIndoor = true;

  // --- формат: «6x6», «6 на 6»; «мини-футбол» это обычно 5x5 ---
  m = take(state, /(?<!\d)(5|6|7|11)\s*(?:x|на)\s*(5|6|7|11)(?!\d)/);
  if (m && m[1] === m[2]) raw.format = `${m[1]}x${m[2]}`;
  else if (has(/мини[\s-]*футбол|минифутбол|футзал/)) raw.format = '5x5';

  // --- район ---
  raw.district = findArea(state.text);

  // --- дата ---
  if ((m = take(state, /(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?![\d:])/))) {
    const year0 = Number(now.date.slice(0, 4));
    let year = m[3] ? Number(m[3]) : year0;
    if (year < 100) year += 2000;
    let d = `${year}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
    if (!m[3] && d < now.date) d = `${year + 1}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
    raw.date = d;
  } else if ((m = take(state, re(`(\\d{1,2})\\s*(${MONTHS.join('|')})`)))) {
    const year = Number(now.date.slice(0, 4));
    const mm = `${pad(MONTHS.indexOf(m[2]) + 1)}-${pad(Number(m[1]))}`;
    raw.date = `${year}-${mm}` < now.date ? `${year + 1}-${mm}` : `${year}-${mm}`;
  } else if (take(state, /послезавтра/)) raw.date = addDays(now.date, 2);
  else if (take(state, /завтра/)) raw.date = addDays(now.date, 1);
  else if (take(state, /сегодня|сейчас/)) raw.date = now.date;
  else if (take(state, re(`${L}выходн[а-я]*`))) {
    raw.date = now.weekday === 0 ? now.date : nextWeekday(now, 6); // суббота; если сегодня воскресенье, то сегодня
  } else {
    const wd = WEEKDAYS.find((w) => w.re.test(state.text));
    if (wd) { raw.date = nextWeekday(now, wd.day); state.text = state.text.replace(wd.re, ' '); }
  }

  // --- цена (сом за час) ---
  // «до 3000 сом», «не дороже 2 тыс», «за 1500», «дешевле 3 тысяч», «3000 сом».
  // Число без единиц считается ценой только от 3 цифр: «до 22» это время, «до 2200» это цена.
  const KW = `${L}(?:до|не\\s+дороже|не\\s+более|максимум|макс\\.?|бюджет|в\\s+пределах|дешевле|за)`;
  m = take(state, re(`${KW}\\s*(?:(?<n1>${NUM})\\s*(?<t1>${THOUSAND})\\s*(?:${CURRENCY})?|(?<n2>${NUM})\\s*(?:${CURRENCY})|(?<n3>\\d{3,}))(?![\\d:.]\\d)`));
  let price = null;
  if (m) {
    const g = m.groups;
    price = g.n1 ? toNum(g.n1) * 1000 : toNum(g.n2 || g.n3);
  } else if ((m = take(state, re(`(?<![\\d.,])(${NUM})\\s*(${THOUSAND}|${CURRENCY})`)))) {
    price = /^(т|k|к)/.test(m[2]) ? toNum(m[1]) * 1000 : toNum(m[1]);
  }
  if (price !== null) raw.maxPriceKgs = price;

  // --- время ---
  const TM = '(\\d{1,2})(?:[:.](\\d{2}))?';
  const notPrice = `(?!\\s*(?:${THOUSAND}|${CURRENCY}))`;
  const hm = (h, mi) => [Number(h), mi === undefined ? 0 : Number(mi)];
  if ((m = take(state, re(`${L}(?:с|от)\\s*${TM}\\s*(?:до|по|-|–)\\s*${TM}(?![\\d:])`)))) {
    const [h1, m1] = hm(m[1], m[2]); const [h2, m2] = hm(m[3], m[4]);
    if (validTime(h1, m1)) raw.timeFrom = hhmm(h1, m1);
    if (validTime(h2, m2)) raw.timeTo = hhmm(h2, m2);
  } else if ((m = take(state, /(?<![\d:])(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})(?![\d:])/))) {
    raw.timeFrom = hhmm(Number(m[1]), Number(m[2]));
    raw.timeTo = hhmm(Number(m[3]), Number(m[4]));
  } else {
    if ((m = take(state, re(`${L}(?:после|позже|не\\s+раньше|начиная\\s+с|от|с)\\s*${TM}${notPrice}(?![\\d:])`)))) {
      const [h, mi] = hm(m[1], m[2]);
      if (validTime(h, mi)) raw.timeFrom = hhmm(h, mi);
    }
    if ((m = take(state, re(`${L}(?:до|не\\s+позже|раньше|закончить\\s+до)\\s*${TM}${notPrice}(?![\\d:])`)))) {
      const [h, mi] = hm(m[1], m[2]);
      if (validTime(h, mi)) raw.timeTo = hhmm(h, mi);
      else if (h === 24 && mi === 0) raw.timeTo = '23:59';
    }
    if (!raw.timeFrom && !raw.timeTo
      && (m = take(state, re(`${L}в\\s*${TM}(?:\\s*(?:час[а-я]*|ч${R}))?${notPrice}(?![\\d:])`)))) {
      const [h, mi] = hm(m[1], m[2]);
      if (validTime(h, mi)) { raw.timeFrom = hhmm(h, mi); raw.timeTo = h === 23 ? '23:59' : hhmm(h + 1, mi); }
    }
  }
  // части суток: только если время не названо явно
  if (!raw.timeFrom && !raw.timeTo) {
    if (has(/после\s+обеда/)) raw.timeFrom = '13:00';
    else if (has(/до\s+обеда/)) raw.timeTo = '13:00';
    else if (has(re(`${L}обед`))) { raw.timeFrom = '12:00'; raw.timeTo = '15:00'; }
    else if (has(re(`${L}вечер`))) raw.timeFrom = '18:00';
    else if (has(re(`${L}утр`))) { raw.timeFrom = '08:00'; raw.timeTo = '12:00'; }
    else if (has(re(`${L}днем`))) { raw.timeFrom = '12:00'; raw.timeTo = '18:00'; }
    else if (has(re(`${L}ночью|${L}поздно`))) raw.timeFrom = '21:00';
  }

  const filters = normalizeFilters(raw, now);
  return { filters, explanation: describeFilters(filters, now) };
}

module.exports = { parseQuery };
