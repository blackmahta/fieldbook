// Общее для умного поиска: допустимые значения, проверка фильтров, «сейчас» в Бишкеке, описание фильтров.
// Любые фильтры (от LLM, от локального парсера, от браузера) проходят через normalizeFilters:
// на SQL попадает только проверенное и приведённое к допустимому виду.

const TZ = process.env.APP_TZ || 'Asia/Bishkek';

const FORMATS = ['5x5', '6x6', '7x7', '11x11'];

// Районы и микрорайоны Бишкека, которые понимает поиск. re ищет название в тексте (после lower-case и «ё» → «е»).
// В JS \b не работает с кириллицей, поэтому границы слов заданы через (?<![а-я]) и (?![а-я]).
const AREAS = [
  { name: 'Асанбай', re: /асанба[йеяю]/ },
  { name: 'Джал', re: /(?<![а-я])джал/ },
  { name: 'Восток-5', re: /восток[\s-]*5|(?<![а-я])восток(?![а-я])/ },
  { name: 'Центр', re: /(?<![а-я])центр/ },
  { name: 'Южные микрорайоны', re: /(?<![а-я])южн[а-я]*|(?<![а-я])юг(?:е|а|у|ом)?(?![а-я])/ },
  { name: 'Аламедин', re: /аламедин/ },
  { name: 'Орто-Сай', re: /орто[\s-]*сай/ },
  { name: 'Октябрьский', re: /октябрьск/ },
  { name: 'Свердловский', re: /свердловск/ },
  { name: 'Ленинский', re: /ленинск/ },
  { name: 'Первомайский', re: /первомайск/ },
];

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

const lower = (s) => String(s).toLowerCase().replace(/ё/g, 'е');

// Название района из произвольного текста («в Асанбае» -> «Асанбай») или null
function findArea(text) {
  const t = lower(text);
  const hit = AREAS.find((a) => a.re.test(t));
  return hit ? hit.name : null;
}

// «Сейчас» по местному времени: { date: 'YYYY-MM-DD', time: 'HH:MM', weekday: 0..6 (0 = воскресенье) }
function nowInTz(at = new Date(), tz = TZ) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, time: `${parts.hour}:${parts.minute}`, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() };
}

function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const isRealDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

function normTime(v) {
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

function normFormat(v) {
  if (typeof v !== 'string') return null;
  const m = lower(v).replace(/[х×]/g, 'x').replace(/\s+/g, '').match(/^(\d{1,2})x(\d{1,2})$/);
  const f = m && m[1] === m[2] ? `${m[1]}x${m[2]}` : null;
  return FORMATS.includes(f) ? f : null;
}

const cleanText = (s, max) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Приводит произвольные фильтры к допустимому виду. Неверное значение превращается в null.
function normalizeFilters(raw, now = nowInTz()) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let district = null;
  if (typeof r.district === 'string' && r.district.trim()) {
    const text = cleanText(r.district, 60);
    district = findArea(text) || text; // неизвестное название оставляем как есть: оно сравнится с районом поля
  }
  const date = isRealDate(r.date) && r.date >= now.date && r.date <= addDays(now.date, 60) ? r.date : null;
  const timeFrom = normTime(r.timeFrom);
  let timeTo = normTime(r.timeTo);
  if (timeFrom && timeTo && timeTo <= timeFrom) timeTo = null;
  const price = Number(r.maxPriceKgs);
  return {
    district,
    isIndoor: typeof r.isIndoor === 'boolean' ? r.isIndoor : null,
    format: normFormat(r.format),
    date,
    timeFrom,
    timeTo,
    maxPriceKgs: r.maxPriceKgs !== null && r.maxPriceKgs !== undefined && r.maxPriceKgs !== '' && Number.isFinite(price) && price > 0 && price <= 1_000_000
      ? Math.round(price) : null,
  };
}

const FILTER_KEYS = ['district', 'isIndoor', 'format', 'date', 'timeFrom', 'timeTo', 'maxPriceKgs'];
const hasAnyFilter = (f) => FILTER_KEYS.some((k) => f[k] !== null);

// «сегодня», «завтра» или «17 декабря»
function dateLabel(date, now = nowInTz()) {
  if (date === now.date) return 'сегодня';
  if (date === addDays(now.date, 1)) return 'завтра';
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

// Короткое описание понятых условий для пользователя («Ищу: крытое поле, район Асанбай, ...»)
function describeFilters(f, now = nowInTz()) {
  if (!hasAnyFilter(f)) {
    return 'Не удалось выделить условия. Опишите район, формат, время или цену, например: «6×6 в центре завтра после 19:00 до 2500 сом».';
  }
  const parts = [];
  if (f.isIndoor === true) parts.push('крытое поле');
  if (f.isIndoor === false) parts.push('открытое поле');
  if (f.district) parts.push(`район ${f.district}`);
  if (f.format) parts.push(`формат ${f.format.replace('x', '×')}`);
  if (f.date) parts.push(dateLabel(f.date, now));
  if (f.timeFrom && f.timeTo) parts.push(`с ${f.timeFrom} до ${f.timeTo}`);
  else if (f.timeFrom) parts.push(`после ${f.timeFrom}`);
  else if (f.timeTo) parts.push(`до ${f.timeTo}`);
  if (f.maxPriceKgs) parts.push(`до ${f.maxPriceKgs} сом в час`);
  return `Ищу: ${parts.join(', ')}.`;
}

module.exports = {
  TZ, FORMATS, AREAS, FILTER_KEYS, MONTHS,
  lower, findArea, nowInTz, addDays, isRealDate, normalizeFilters, hasAnyFilter, dateLabel, describeFilters,
};
