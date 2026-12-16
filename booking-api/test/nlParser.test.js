// Локальный разбор запроса. «Сейчас» зафиксировано: среда, 16 декабря 2026, 14:40 по Бишкеку.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseQuery } = require('../src/nlParser');
const { normalizeFilters, nowInTz, describeFilters } = require('../src/aiFilters');

const NOW = new Date('2026-12-16T08:40:00Z'); // 14:40 в Бишкеке (UTC+6)
const parse = (q) => parseQuery(q, NOW).filters;
const empty = { district: null, isIndoor: null, format: null, date: null, timeFrom: null, timeTo: null, maxPriceKgs: null };
const expectF = (q, over) => assert.deepEqual(parse(q), { ...empty, ...over }, q);

describe('nowInTz', () => {
  it('считает по Бишкеку, а не по UTC', () => {
    assert.deepEqual(nowInTz(new Date('2026-12-16T20:30:00Z')), { date: '2026-12-17', time: '02:30', weekday: 4 });
    assert.deepEqual(nowInTz(NOW), { date: '2026-12-16', time: '14:40', weekday: 3 });
  });
});

describe('локальный парсер', () => {
  it('пример из ТЗ', () => {
    expectF('Крытый манеж 6×6 в Асанбае сегодня после 20:00 до 3000 сом',
      { district: 'Асанбай', isIndoor: true, format: '6x6', date: '2026-12-16', timeFrom: '20:00', maxPriceKgs: 3000 });
  });
  it('завтра вечером, «5 на 5», центр', () => {
    expectF('завтра вечером футбол 5 на 5 в центре', { district: 'Центр', format: '5x5', date: '2026-12-17', timeFrom: '18:00' });
  });
  it('выходные: ближайшая суббота; открытое; тысячи', () => {
    expectF('на выходных открытое поле до 2 тысяч', { isIndoor: false, date: '2026-12-19', maxPriceKgs: 2000 });
  });
  it('день недели и диапазон времени', () => {
    expectF('в пятницу с 19 до 21', { date: '2026-12-18', timeFrom: '19:00', timeTo: '21:00' });
    expectF('в пятницу 19:00-21:00', { date: '2026-12-18', timeFrom: '19:00', timeTo: '21:00' });
  });
  it('послезавтра утром', () => {
    expectF('послезавтра утром', { date: '2026-12-18', timeFrom: '08:00', timeTo: '12:00' });
  });
  it('кириллическая «х» в формате и «до 22:00» как время, не цена', () => {
    expectF('Джал 7х7 до 22:00', { district: 'Джал', format: '7x7', timeTo: '22:00' });
  });
  it('«до 22» без единиц это время; «до 2200» это цена', () => {
    expectF('поле до 22', { timeTo: '22:00' });
    expectF('поле до 2200', { maxPriceKgs: 2200 });
  });
  it('мини-футбол это 5x5; «за 1500 сом» это цена; Восток-5', () => {
    expectF('мини-футбол в Восток-5 за 1500 сом', { district: 'Восток-5', format: '5x5', maxPriceKgs: 1500 });
  });
  it('даты текстом и числами', () => {
    expectF('20 декабря после 18', { date: '2026-12-20', timeFrom: '18:00' });
    expectF('21.12 в 19:00', { date: '2026-12-21', timeFrom: '19:00', timeTo: '20:00' });
    expectF('5 января', { date: '2027-01-05' });
  });
  it('цена словами и без ключевого слова', () => {
    expectF('дешевле 3 тыс', { maxPriceKgs: 3000 });
    expectF('2500 сом', { maxPriceKgs: 2500 });
    expectF('не дороже 1,5 тыс сом', { maxPriceKgs: 1500 });
  });
  it('день недели «сегодня»: среда это сегодня; воскресенье', () => {
    expectF('в среду', { date: '2026-12-16' });
    expectF('в воскресенье', { date: '2026-12-20' });
  });
  it('районы Бишкека', () => {
    assert.equal(parse('в Аламедине').district, 'Аламедин');
    assert.equal(parse('Южные микрорайоны').district, 'Южные микрорайоны');
    assert.equal(parse('на юге города').district, 'Южные микрорайоны');
    assert.equal(parse('Свердловский район').district, 'Свердловский');
    assert.equal(parse('Орто-Сай').district, 'Орто-Сай');
  });
  it('11x11 и крытый зал', () => {
    expectF('11х11 стадион', { format: '11x11' });
    expectF('в зале', { isIndoor: true });
  });
  it('до 20:30 сегодня', () => {
    expectF('до 20:30 сегодня', { date: '2026-12-16', timeTo: '20:30' });
  });
  it('пустой и бессмысленный запрос: все фильтры пусты, понятная подсказка', () => {
    expectF('привет');
    expectF('   ');
    assert.match(parseQuery('привет', NOW).explanation, /Не удалось выделить/);
  });
  it('формат 8x8 и несуществующее время не принимаются', () => {
    expectF('8 на 8');
    expectF('после 25:00');
  });
  it('explanation перечисляет понятое', () => {
    const e = parseQuery('Крытый манеж 6×6 в Асанбае сегодня после 20:00 до 3000 сом', NOW).explanation;
    assert.equal(e, 'Ищу: крытое поле, район Асанбай, формат 6×6, сегодня, после 20:00, до 3000 сом в час.');
  });
});

describe('normalizeFilters: ответ LLM и браузера не принимается на веру', () => {
  const now = nowInTz(NOW);
  it('приводит и отбрасывает неверное', () => {
    const f = normalizeFilters({
      district: 'в Асанбае', isIndoor: 'yes', format: '6х6', date: '2026-02-30', timeFrom: '9:5', timeTo: '25:00', maxPriceKgs: '3000',
    }, now);
    assert.deepEqual(f, { district: 'Асанбай', isIndoor: null, format: '6x6', date: null, timeFrom: null, timeTo: null, maxPriceKgs: 3000 });
  });
  it('прошлая и слишком далёкая дата отбрасываются; время "до" не раньше "после"', () => {
    assert.equal(normalizeFilters({ date: '2026-12-15' }, now).date, null);
    assert.equal(normalizeFilters({ date: '2027-06-01' }, now).date, null);
    assert.equal(normalizeFilters({ date: '2026-12-16' }, now).date, '2026-12-16');
    const f = normalizeFilters({ timeFrom: '20:00', timeTo: '19:00' }, now);
    assert.equal(f.timeTo, null);
  });
  it('цена: только положительное число в разумных пределах', () => {
    for (const v of [-5, 0, 'abc', 1e9, Infinity, null]) assert.equal(normalizeFilters({ maxPriceKgs: v }, now).maxPriceKgs, null, String(v));
    assert.equal(normalizeFilters({ maxPriceKgs: 2999.6 }, now).maxPriceKgs, 3000);
  });
  it('мусор вместо объекта и управляющие символы в районе', () => {
    assert.deepEqual(normalizeFilters('x', now), empty);
    assert.deepEqual(normalizeFilters(null, now), empty);
    assert.equal(normalizeFilters({ district: 'Чуй\u0000\n  проспект' }, now).district, 'Чуй проспект');
    assert.equal(normalizeFilters({ district: 'я'.repeat(500) }, now).district.length, 60);
  });
  it('describeFilters для диапазона времени', () => {
    assert.match(describeFilters({ ...empty, timeFrom: '18:00', timeTo: '21:00' }, now), /с 18:00 до 21:00/);
  });
});
