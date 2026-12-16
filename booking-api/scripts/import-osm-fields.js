#!/usr/bin/env node
// Выгрузка футбольных площадок Бишкека из OpenStreetMap (Overpass API) в формат нашей модели `fields`.
//
// Примеры:
//   node scripts/import-osm-fields.js --out db/osm-fields.sql            # скачать и сохранить SQL
//   node scripts/import-osm-fields.js --format json --out osm.json       # то же в JSON
//   node scripts/import-osm-fields.js --input overpass-response.json     # без сети, из готового ответа
//   psql <база> -f db/osm-fields.sql                                     # загрузить в базу
//
// Параметры: --format sql|json (по умолчанию sql), --out <файл> (иначе в stdout),
//   --owner-id <id> (владелец новых полей, по умолчанию 2 = owner@example.com из демо),
//   --price <сом/час> (цена, по умолчанию 1500: в OSM цен нет, это заглушка, потом правит владелец),
//   --all (включить и поля без названия; по умолчанию они пропускаются),
//   --endpoint <url> (другой сервер Overpass).
//
// Данные © участники OpenStreetMap, лицензия ODbL (https://www.openstreetmap.org/copyright).
// На карте сайта подпись об авторстве уже выводится; при публикации базы оставляйте её.
// Требуется Node 18+ (встроенный fetch). Дополнительных пакетов не нужно.

const fs = require('node:fs');

// Границы Бишкека с запасом (юг, запад, север, восток). Всё, что вне их, отбрасывается.
const BBOX = { south: 42.78, west: 74.45, north: 42.96, east: 74.78 };
const DEFAULT_ENDPOINT = 'https://overpass-api.de/api/interpreter';

const SURFACES = {
  grass: 'трава',
  artificial_turf: 'искусственная трава',
  turf: 'искусственная трава',
  asphalt: 'асфальт',
  concrete: 'бетон',
  sand: 'песок',
  gravel: 'гравий',
  ground: 'грунт',
  dirt: 'грунт',
  tartan: 'резиновое покрытие',
  rubber: 'резиновое покрытие',
  wood: 'паркет',
};

// Запрос Overpass: площадки и стадионы для футбола/мини-футбола в границах BBOX.
function buildQuery(b = BBOX) {
  const bbox = `${b.south},${b.west},${b.north},${b.east}`;
  return `[out:json][timeout:90][bbox:${bbox}];
(
  nwr["leisure"="pitch"]["sport"~"(^|;)(soccer|football|futsal)(;|$)"];
  nwr["leisure"="stadium"]["sport"~"(^|;)(soccer|football|futsal)(;|$)"];
  nwr["leisure"="sports_centre"]["sport"~"(^|;)(soccer|football|futsal)(;|$)"];
);
out center tags;`;
}

const clean = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '');

function pointOf(el) {
  const lat = el.type === 'node' ? el.lat : el.center?.lat;
  const lon = el.type === 'node' ? el.lon : el.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

const inBbox = ({ lat, lon }, b = BBOX) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;

function describe(tags) {
  const parts = [];
  if (tags.leisure === 'stadium') parts.push('Стадион');
  else if (tags.leisure === 'sports_centre') parts.push('Спортивный центр');
  else parts.push('Футбольное поле');
  if (/(^|;)futsal(;|$)/.test(tags.sport || '')) parts.push('мини-футбол');
  const surface = SURFACES[tags.surface];
  if (surface) parts.push(`покрытие: ${surface}`);
  if (tags.lit === 'yes') parts.push('есть освещение');
  if (tags.access === 'private' || tags.access === 'no') parts.push('вход ограничен, уточняйте доступ');
  return `${parts.join(', ')}. Данные OpenStreetMap, цена ориентировочная.`;
}

function addressOf(tags, point) {
  const street = clean(tags['addr:street']);
  const house = clean(tags['addr:housenumber']);
  if (street) return house ? `${street}, ${house}` : street;
  return `Бишкек, ${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`; // адреса в OSM нет: оставляем точку
}

// Ответ Overpass -> массив полей в формате модели. Возвращает { fields, skipped }.
function convert(response, { price = 1500, all = false, bbox = BBOX } = {}) {
  const fields = [];
  const seen = new Set();
  const skipped = { noPoint: 0, outside: 0, unnamed: 0, duplicate: 0 };

  for (const el of response?.elements || []) {
    const tags = el.tags || {};
    const point = pointOf(el);
    if (!point) { skipped.noPoint += 1; continue; }
    if (!inBbox(point, bbox)) { skipped.outside += 1; continue; }

    const name = clean(tags['name:ru']) || clean(tags.name);
    if (!name && !all) { skipped.unnamed += 1; continue; }

    const lat = Number(point.lat.toFixed(6));
    const lng = Number(point.lon.toFixed(6));
    const finalName = name || `Футбольное поле (OSM ${el.type}/${el.id})`;
    const key = `${finalName.toLowerCase()}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
    if (seen.has(key)) { skipped.duplicate += 1; continue; }
    seen.add(key);

    fields.push({
      name: finalName.slice(0, 150),
      description: describe(tags),
      sport: 'football',
      district: null,
      address: addressOf(tags, point).slice(0, 255),
      latitude: lat,
      longitude: lng,
      pricePerHour: price,
      osm: `${el.type}/${el.id}`,
    });
  }
  return { fields, skipped };
}

// ---------- SQL ----------

// Строковый литерал PostgreSQL: одинарные кавычки удваиваются, управляющие символы убираются.
// OSM редактирует кто угодно, поэтому текст из него считается недоверенным.
function lit(v) {
  if (v === null || v === undefined) return 'NULL';
  return `'${String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/'/g, "''")}'`;
}

function num(v) {
  if (!Number.isFinite(v)) throw new Error(`Некорректное число: ${v}`);
  return String(v);
}

function toSql(fields, { ownerId = 2 } = {}) {
  const owner = Number(ownerId);
  if (!Number.isSafeInteger(owner) || owner <= 0) throw new Error('ownerId должен быть положительным целым');

  const out = [
    '-- Сгенерировано scripts/import-osm-fields.js. Данные © участники OpenStreetMap (ODbL).',
    `-- Полей: ${fields.length}. Скрипт можно запускать повторно: уже добавленные поля пропускаются.`,
    'BEGIN;',
    '',
  ];
  for (const f of fields) {
    out.push(
      `-- OSM ${f.osm}`,
      'INSERT INTO fields (owner_id, name, description, sport, district, address, latitude, longitude, price_per_hour)',
      `SELECT ${owner}, ${lit(f.name)}, ${lit(f.description)}, ${lit(f.sport)}::sport_type, ${lit(f.district)}, ${lit(f.address)},`,
      `       ${num(f.latitude)}, ${num(f.longitude)}, ${num(f.pricePerHour)}`,
      ` WHERE NOT EXISTS (SELECT 1 FROM fields WHERE name = ${lit(f.name)}`,
      `                    AND round(latitude, 4) = ${num(Number(f.latitude.toFixed(4)))} AND round(longitude, 4) = ${num(Number(f.longitude.toFixed(4)))});`,
      '',
    );
  }
  out.push(
    '-- Слоты 08:00-22:00 (Asia/Bishkek) на 14 дней для полей, у которых слотов ещё нет',
    'INSERT INTO slots (field_id, start_time, end_time, price)',
    'SELECT f.id,',
    "       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek',",
    "       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h + 1)) AT TIME ZONE 'Asia/Bishkek',",
    '       f.price_per_hour',
    '  FROM fields f',
    ' CROSS JOIN generate_series(0, 13) AS d',
    ' CROSS JOIN generate_series(8, 21) AS h',
    ' WHERE NOT EXISTS (SELECT 1 FROM slots s WHERE s.field_id = f.id)',
    "   AND ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek' > now();",
    '',
    'COMMIT;',
    '',
  );
  return out.join('\n');
}

// ---------- CLI ----------

function parseArgs(argv) {
  const opts = { format: 'sql', ownerId: 2, price: 1500, all: false, endpoint: DEFAULT_ENDPOINT };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`У параметра ${a} нет значения`);
      i += 1;
      return argv[i];
    };
    if (a === '--input') opts.input = next();
    else if (a === '--out') opts.out = next();
    else if (a === '--format') opts.format = next();
    else if (a === '--owner-id') opts.ownerId = Number(next());
    else if (a === '--price') opts.price = Number(next());
    else if (a === '--endpoint') opts.endpoint = next();
    else if (a === '--all') opts.all = true;
    else throw new Error(`Неизвестный параметр: ${a}`);
  }
  if (!['sql', 'json'].includes(opts.format)) throw new Error('--format: sql или json');
  if (!Number.isFinite(opts.price) || opts.price < 0) throw new Error('--price: неотрицательное число');
  return opts;
}

async function fetchOverpass(endpoint, query) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'fieldbook-osm-import/1.0' },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Overpass ответил ${res.status}`);
  return res.json();
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const response = opts.input
    ? JSON.parse(fs.readFileSync(opts.input, 'utf8'))
    : await fetchOverpass(opts.endpoint, buildQuery());

  const { fields, skipped } = convert(response, { price: opts.price, all: opts.all });
  const text = opts.format === 'json'
    ? `${JSON.stringify(fields, null, 2)}\n`
    : toSql(fields, { ownerId: opts.ownerId });

  if (opts.out) fs.writeFileSync(opts.out, text, 'utf8');
  else process.stdout.write(text);

  console.error(`Полей: ${fields.length}. Пропущено: без координат ${skipped.noPoint}, вне Бишкека ${skipped.outside}, `
    + `без названия ${skipped.unnamed}${opts.all ? ' (включены флагом --all)' : ''}, дубликатов ${skipped.duplicate}.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Ошибка: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { BBOX, buildQuery, convert, toSql, lit, parseArgs };
