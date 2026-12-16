// Тесты скрипта выгрузки из OSM. Сеть не нужна: ответ Overpass подставляется вручную
// (имена и координаты в примере выдуманные, важна только структура ответа Overpass).
// Часть тестов выполняет сгенерированный SQL в БД (нужна БД с db/schema.sql).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildQuery, convert, toSql, lit, parseArgs } = require('../scripts/import-osm-fields');
const { createPool } = require('../src/db');

const EVIL = "Тест'); DROP TABLE fields; --";
const response = {
  elements: [
    { type: 'node', id: 1, lat: 42.8701, lon: 74.6101, tags: { name: 'Тест Поле А', sport: 'soccer', leisure: 'pitch', surface: 'artificial_turf', lit: 'yes' } },
    { type: 'way', id: 2, center: { lat: 42.8801, lon: 74.5901 }, tags: { 'name:ru': 'Тест Поле Б', name: 'Test B', sport: 'futsal;basketball', leisure: 'pitch', 'addr:street': 'ул. Тестовая', 'addr:housenumber': '5' } },
    { type: 'way', id: 3, center: { lat: 42.8601, lon: 74.5801 }, tags: { sport: 'soccer', leisure: 'pitch' } }, // без названия
    { type: 'node', id: 4, lat: 41.0, lon: 70.0, tags: { name: 'Тест Далеко', sport: 'soccer', leisure: 'pitch' } }, // вне Бишкека
    { type: 'node', id: 5, lat: 42.8701, lon: 74.6101, tags: { name: 'Тест Поле А', sport: 'soccer', leisure: 'pitch' } }, // дубликат
    { type: 'relation', id: 6, tags: { name: 'Тест Без Координат', sport: 'soccer' } }, // нет center
    { type: 'node', id: 7, lat: 42.8501, lon: 74.5701, tags: { name: EVIL, sport: 'soccer', leisure: 'pitch', access: 'private' } },
  ],
};

describe('Выгрузка полей из OSM', () => {
  it('запрос Overpass содержит границы и нужные теги', () => {
    const q = buildQuery();
    assert.match(q, /\[out:json\]/);
    assert.match(q, /bbox:42\.78,74\.45,42\.96,74\.78/);
    assert.match(q, /leisure"="pitch"/);
    assert.match(q, /out center tags/);
  });

  it('преобразует элементы в модель и отбрасывает лишнее', () => {
    const { fields, skipped } = convert(response, { price: 1700 });
    assert.deepEqual(fields.map((f) => f.name), ['Тест Поле А', 'Тест Поле Б', EVIL]);
    assert.deepEqual(skipped, { noPoint: 1, outside: 1, unnamed: 1, duplicate: 1 });

    const [a, b, c] = fields;
    assert.equal(a.sport, 'football');
    assert.equal(a.latitude, 42.8701);
    assert.equal(a.longitude, 74.6101);
    assert.equal(a.pricePerHour, 1700);
    assert.match(a.description, /искусственная трава/);
    assert.match(a.description, /освещение/);
    assert.match(a.address, /^Бишкек, 42\.8701/); // адреса в OSM нет: точка
    assert.equal(b.address, 'ул. Тестовая, 5');
    assert.equal(b.latitude, 42.8801); // center у way
    assert.match(b.description, /мини-футбол/);
    assert.match(c.description, /вход ограничен/);
  });

  it('--all включает поля без названия с понятным именем', () => {
    const { fields } = convert(response, { all: true });
    assert.ok(fields.some((f) => f.name === 'Футбольное поле (OSM way/3)'));
  });

  it('lit экранирует кавычки и управляющие символы', () => {
    assert.equal(lit("O'Brien"), "'O''Brien'");
    assert.equal(lit('a\u0000b\nc'), "'a b c'");
    assert.equal(lit(null), 'NULL');
  });

  it('toSql отклоняет плохого владельца и не пропускает NaN', () => {
    assert.throws(() => toSql([], { ownerId: 'x' }));
    assert.throws(() => toSql([{ name: 'a', description: '', sport: 'football', district: null, address: 'a', latitude: NaN, longitude: 1, pricePerHour: 1, osm: 'node/1' }]));
  });

  it('параметры командной строки', () => {
    assert.deepEqual(parseArgs(['--format', 'json', '--price', '2000', '--all']).price, 2000);
    assert.throws(() => parseArgs(['--format', 'xml']));
    assert.throws(() => parseArgs(['--нет']));
    assert.throws(() => parseArgs(['--price', '-5']));
  });

  describe('SQL в базе', () => {
    let pool, ownerId;
    before(async () => {
      pool = createPool();
      ({ rows: [{ id: ownerId }] } = await pool.query(`SELECT id FROM users WHERE email = 'owner@example.com'`));
    });
    after(async () => {
      await pool.query(`DELETE FROM fields WHERE name LIKE 'Тест Поле %' OR name = $1`, [EVIL]); // слоты удалятся каскадом
      await pool.end();
    });

    it('вставляет поля, создаёт слоты, повторный запуск не дублирует, инъекции нет', async () => {
      const { fields } = convert(response, { price: 1700 });
      const sql = toSql(fields, { ownerId });

      await pool.query(sql);
      const rows = (await pool.query(`SELECT name, latitude, longitude, price_per_hour, sport FROM fields WHERE name LIKE 'Тест Поле %' OR name = $1 ORDER BY name`, [EVIL])).rows;
      assert.equal(rows.length, 3);
      assert.ok(rows.some((r) => r.name === EVIL), 'имя с кавычками сохранилось как текст');
      assert.equal((await pool.query(`SELECT to_regclass('public.fields') AS t`)).rows[0].t, 'fields'); // таблица на месте

      const slots = await pool.query(`SELECT count(*)::int AS n FROM slots s JOIN fields f ON f.id = s.field_id WHERE f.name LIKE 'Тест Поле %'`);
      assert.ok(slots.rows[0].n > 2 * 14 * 10, `слотов: ${slots.rows[0].n}`);

      await pool.query(sql); // повторно
      const again = await pool.query(`SELECT count(*)::int AS n FROM fields WHERE name LIKE 'Тест Поле %' OR name = $1`, [EVIL]);
      assert.equal(again.rows[0].n, 3);
    });
  });
});
