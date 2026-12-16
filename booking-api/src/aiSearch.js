const express = require('express');
const { ApiError } = require('./errors');
const { rateLimit } = require('./rateLimit');
const { toField } = require('./fields');
const { TZ, FILTER_KEYS, nowInTz, normalizeFilters, hasAnyFilter, describeFilters, dateLabel } = require('./aiFilters');
const { parseQuery } = require('./nlParser');

const MAX_QUERY = 300;
const MAX_FIELDS = 12;
const MAX_SLOTS_PER_FIELD = 8;

// ---------- подбор полей и свободных слотов под фильтры ----------

// Поля (только футбол) со свободными слотами, подходящими под фильтры. Без даты берём ближайший день, где есть результат.
async function searchFields(pool, filters) {
  const { rows } = await pool.query(
    `SELECT f.id, f.name, f.sport, f.district, f.address, f.price_per_hour, f.photo_url,
            f.latitude, f.longitude, f.is_indoor, f.formats, f.area,
            s.slot_id, s.start_time, s.price,
            to_char(s.start_time AT TIME ZONE $1, 'HH24:MI')      AS time,
            to_char(s.end_time   AT TIME ZONE $1, 'HH24:MI')      AS time_end,
            to_char(s.start_time AT TIME ZONE $1, 'YYYY-MM-DD')   AS local_date
       FROM fields f
       JOIN available_slots s ON s.field_id = f.id
      WHERE f.is_active AND f.sport = 'football'
        AND ($2::text    IS NULL OR f.district = $2 OR f.area = $2)
        AND ($3::boolean IS NULL OR f.is_indoor = $3)
        AND ($4::text    IS NULL OR $4 = ANY (f.formats))
        AND ($5::date    IS NULL OR (s.start_time AT TIME ZONE $1)::date = $5::date)
        AND ($6::time    IS NULL OR (s.start_time AT TIME ZONE $1)::time >= $6::time)
        AND ($7::time    IS NULL OR (s.end_time   AT TIME ZONE $1)::time <= $7::time)
        AND ($8::numeric IS NULL OR s.price <= $8::numeric)
      ORDER BY s.start_time, f.id
      LIMIT 800`,
    [TZ, filters.district, filters.isIndoor, filters.format, filters.date, filters.timeFrom, filters.timeTo, filters.maxPriceKgs],
  );

  const usedDate = rows.length ? (filters.date || rows[0].local_date) : filters.date;
  const dayRows = filters.date ? rows : rows.filter((r) => r.local_date === usedDate);

  const byField = new Map();
  for (const r of dayRows) {
    if (!byField.has(r.id)) byField.set(r.id, { row: r, slots: [] });
    byField.get(r.id).slots.push({ id: r.slot_id, date: r.local_date, time: r.time, timeEnd: r.time_end, price: Number(r.price) });
  }
  const all = [...byField.values()];
  const fields = all.slice(0, MAX_FIELDS).map(({ row, slots }) => ({
    ...toField(row),
    slotsTotal: slots.length,
    minPrice: Math.min(...slots.map((s) => s.price)),
    slots: slots.slice(0, MAX_SLOTS_PER_FIELD),
  }));
  return { fields, fieldsTotal: all.length, slotsTotal: dayRows.length, usedDate };
}

const plural = (n, one, few, many) => {
  const m10 = n % 10; const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

// Какое условие ослабить, чтобы что-то нашлось: пробуем убрать каждое по отдельности
const RELAX = [
  { keys: ['maxPriceKgs'], label: 'Без ограничения по цене' },
  { keys: ['timeFrom', 'timeTo'], label: 'В любое время' },
  { keys: ['district'], label: 'Другие районы' },
  { keys: ['isIndoor'], label: 'Крытые и открытые' },
  { keys: ['format'], label: 'Любой формат' },
  { keys: ['date'], label: 'Ближайшие свободные дни' },
];

async function relaxSuggestions(pool, filters) {
  const out = [];
  for (const r of RELAX) {
    if (!r.keys.some((k) => filters[k] !== null)) continue;
    const relaxed = { ...filters };
    for (const k of r.keys) relaxed[k] = null;
    const res = await searchFields(pool, relaxed);
    if (res.fieldsTotal > 0) {
      out.push({ drop: r.keys, label: r.label, fields: res.fieldsTotal, slots: res.slotsTotal, date: res.usedDate });
    }
  }
  return out.sort((a, b) => b.fields - a.fields).slice(0, 4);
}

// ---------- понимание запроса ----------

const cleanExplanation = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : '');

// LLM, если он есть; при ошибке или пустом результате локальный разбор. Пользователь ошибок не видит.
async function understand(query, at, llm) {
  const now = nowInTz(at);
  if (llm) {
    try {
      const { raw, explanation } = await llm(query, at);
      const filters = normalizeFilters(raw, now);
      const local = parseQuery(query, at);
      // LLM ничего не извлёк, а правила смогли: берём правила
      if (!hasAnyFilter(filters) && hasAnyFilter(local.filters)) return { ...local, source: 'rules' };
      return { filters, explanation: cleanExplanation(explanation) || describeFilters(filters, now), source: 'llm' };
    } catch (err) {
      console.warn('AI-поиск: LLM недоступен, работает локальный разбор:', err.message);
    }
  }
  return { ...parseQuery(query, at), source: 'rules' };
}

function aiSearchRouter(pool, { llm, rateLimit: limit, now: clock = () => new Date() } = {}) {
  const router = express.Router();
  // Ограничиваем только запросы с текстом (они стоят денег); пересчёт по готовым фильтрам дешёвый
  const limiter = limit && limit.max ? rateLimit(limit) : null;
  const limitQueries = (req, res, next) => (limiter && req.body && req.body.query !== undefined ? limiter(req, res, next) : next());

  // ---------------------------------------------------------------
  // POST /api/ai-search
  //   { "query": "Крытый манеж 6×6 в Асанбае сегодня после 20:00 до 3000 сом" }  понять текст
  //   { "filters": { ... } }                                                       пересчитать готовые фильтры (сброс тега)
  // Дата и время берутся с сервера в часовом поясе Asia/Bishkek.
  // ---------------------------------------------------------------
  router.post('/', limitQueries, async (req, res) => {
    const body = req.body || {};
    const at = clock();
    const now = nowInTz(at);

    let understood;
    if (body.query !== undefined) {
      if (typeof body.query !== 'string' || body.query.trim() === '') {
        throw new ApiError(400, 'validation_error', 'query: опишите, какое поле нужно');
      }
      const query = body.query.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
      if (query.length > MAX_QUERY) throw new ApiError(400, 'validation_error', `query: не более ${MAX_QUERY} символов`);
      understood = await understand(query, at, llm);
    } else if (body.filters && typeof body.filters === 'object' && !Array.isArray(body.filters)) {
      const filters = normalizeFilters(body.filters, now);
      understood = { filters, explanation: describeFilters(filters, now), source: 'filters' };
    } else {
      throw new ApiError(400, 'validation_error', 'Нужен query (текст) или filters (объект)');
    }

    const { filters } = understood;
    const found = await searchFields(pool, filters);
    const empty = found.fieldsTotal === 0;
    const suggestions = empty && hasAnyFilter(filters) ? await relaxSuggestions(pool, filters) : [];

    let summary;
    if (!hasAnyFilter(filters)) {
      summary = 'Условия не распознаны, поэтому показаны все свободные слоты ближайшего дня. Опишите район, формат, время или цену.';
    } else if (!empty) {
      summary = `Найдено ${found.fieldsTotal} ${plural(found.fieldsTotal, 'поле', 'поля', 'полей')} и ${found.slotsTotal} свободных ${plural(found.slotsTotal, 'слот', 'слота', 'слотов')}`
        + `${found.usedDate ? ` на ${dateLabel(found.usedDate, now)}` : ''}.`;
      if (!filters.date && found.usedDate && found.usedDate !== now.date) {
        summary += ' Сегодня подходящих слотов нет, показан ближайший день.';
      }
    } else {
      summary = 'По этим условиям свободных слотов нет.'
        + (suggestions.length ? ' Попробуйте ослабить одно из условий:' : ' Попробуйте изменить условия.');
    }

    res.json({
      source: understood.source, // llm | rules | filters
      filters,
      explanation: understood.explanation,
      summary,
      usedDate: found.usedDate,
      fields: found.fields,
      total: { fields: found.fieldsTotal, slots: found.slotsTotal },
      suggestions,
    });
  });

  return router;
}

module.exports = { aiSearchRouter, searchFields, relaxSuggestions, plural, understand, FILTER_KEYS };
