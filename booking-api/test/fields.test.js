// Тесты каталога полей и свободных слотов. Нужна БД с db/schema.sql.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');

describe('API полей и слотов', () => {
  let pool, server, base;
  let ownerId, inactiveFieldId, bookedUserId;
  let field; // активное поле из демо-данных
  const slotsToClean = [];

  const get = async (path) => {
    const res = await fetch(base + path);
    return { status: res.status, body: await res.json() };
  };

  before(async () => {
    pool = createPool();
    server = createApp({ pool, jwtSecret: 'test-secret-for-integration-tests' }).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    ({ rows: [{ id: ownerId }] } = await pool.query(`SELECT id FROM users WHERE email = 'owner@example.com'`));
    ({ rows: [{ id: bookedUserId }] } = await pool.query(`SELECT id FROM users WHERE email = 'player@example.com'`));
    ({ rows: [field] } = await pool.query(
      'SELECT id, sport FROM fields WHERE is_active ORDER BY id LIMIT 1',
    ));
    ({ rows: [{ id: inactiveFieldId }] } = await pool.query(
      `INSERT INTO fields (owner_id, name, sport, address, price_per_hour, is_active)
       VALUES ($1, 'Тест: выключенное поле', 'tennis', 'ул. Тестовая, 1', 100, false) RETURNING id`,
      [ownerId],
    ));
  });

  after(async () => {
    await pool.query('DELETE FROM bookings WHERE slot_id = ANY($1)', [slotsToClean]);
    await pool.query('DELETE FROM slots WHERE id = ANY($1)', [slotsToClean]);
    await pool.query('DELETE FROM fields WHERE id = $1', [inactiveFieldId]);
    await new Promise((r) => server.close(r));
    await pool.end();
  });

  describe('GET /api/fields', () => {
    it('открыт без токена, отдаёт поля в формате фронтенда', async () => {
      const r = await get('/api/fields');
      assert.equal(r.status, 200);
      assert.ok(r.body.fields.length >= 1);
      const f = r.body.fields[0];
      for (const key of ['id', 'name', 'sport', 'sportCode', 'address', 'pricePerHour']) {
        assert.ok(key in f, `нет поля ${key}`);
      }
      assert.equal(typeof f.pricePerHour, 'number');
      assert.equal(typeof f.id, 'number');
    });

    it('у полей есть фото: по виду спорта или своё', async () => {
      const r = await get('/api/fields');
      for (const f of r.body.fields.filter((x) => x.sportCode !== 'other')) {
        assert.ok(f.photoUrl, `нет фото у ${f.name}`);
        assert.ok(f.photos.length >= 1);
        assert.match(f.photoUrl, /^https:\/\/images\.unsplash\.com\/photo-/);
        assert.equal(f.photos[0], f.photoUrl);
      }
    });

    it('собственное photo_url поля важнее фото по умолчанию', async () => {
      await pool.query(`UPDATE fields SET photo_url = 'https://example.com/own.jpg' WHERE id = $1`, [inactiveFieldId]);
      await pool.query(`UPDATE fields SET is_active = true WHERE id = $1`, [inactiveFieldId]);
      try {
        const r = await get(`/api/fields/${inactiveFieldId}`);
        assert.deepEqual(r.body.field.photos, ['https://example.com/own.jpg']);
      } finally {
        await pool.query(`UPDATE fields SET is_active = false WHERE id = $1`, [inactiveFieldId]);
      }
    });

    it('не показывает выключенные поля', async () => {
      const r = await get('/api/fields');
      assert.ok(!r.body.fields.some((f) => f.id === inactiveFieldId));
    });

    it('фильтр по виду спорта', async () => {
      const r = await get(`/api/fields?sport=${field.sport}`);
      assert.equal(r.status, 200);
      assert.ok(r.body.fields.length >= 1);
      assert.ok(r.body.fields.every((f) => f.sportCode === field.sport));
    });

    it('неизвестный sport: 400', async () => {
      const r = await get('/api/fields?sport=curling');
      assert.equal(r.status, 400);
      assert.equal(r.body.error.code, 'validation_error');
    });

    it('поиск q: символы % и _ ищутся буквально', async () => {
      const all = await get('/api/fields');
      const word = all.body.fields[0].name.slice(0, 4);
      const found = await get(`/api/fields?q=${encodeURIComponent(word)}`);
      assert.ok(found.body.fields.some((f) => f.id === all.body.fields[0].id));
      const wildcard = await get('/api/fields?q=%25');
      assert.equal(wildcard.body.fields.length, 0);
    });
  });

  describe('GET /api/fields/:id', () => {
    it('детали поля с описанием', async () => {
      const r = await get(`/api/fields/${field.id}`);
      assert.equal(r.status, 200);
      assert.equal(r.body.field.id, field.id);
      assert.ok('description' in r.body.field);
    });

    it('несуществующее или выключенное: 404', async () => {
      assert.equal((await get('/api/fields/999999999')).status, 404);
      const r = await get(`/api/fields/${inactiveFieldId}`);
      assert.equal(r.status, 404);
      assert.equal(r.body.error.code, 'field_not_found');
    });

    it('неверный id: 400', async () => {
      for (const id of ['abc', '0', '-1', '1.5']) {
        assert.equal((await get(`/api/fields/${id}`)).status, 400, id);
      }
    });
  });

  describe('GET /api/fields/:id/slots', () => {
    it('без date отдаёт будущие свободные слоты по возрастанию времени', async () => {
      const r = await get(`/api/fields/${field.id}/slots`);
      assert.equal(r.status, 200);
      const { slots } = r.body;
      assert.ok(slots.length > 0);
      for (const key of ['id', 'date', 'time', 'timeEnd', 'startTime', 'endTime', 'price']) assert.ok(key in slots[0]);
      assert.match(slots[0].timeEnd, /^\d{2}:\d{2}$/);
      assert.match(slots[0].time, /^\d{2}:\d{2}$/);
      const times = slots.map((s) => Date.parse(s.startTime));
      assert.deepEqual(times, [...times].sort((a, b) => a - b));
      assert.ok(times.every((t) => t > Date.now()));
    });

    it('с date отдаёт только слоты этого дня', async () => {
      const all = (await get(`/api/fields/${field.id}/slots`)).body.slots;
      const day = all[all.length - 1].date;
      const r = await get(`/api/fields/${field.id}/slots?date=${day}`);
      assert.equal(r.status, 200);
      assert.ok(r.body.slots.length > 0);
      assert.ok(r.body.slots.every((s) => s.date === day));
    });

    it('день без слотов: пустой список, не ошибка', async () => {
      const r = await get(`/api/fields/${field.id}/slots?date=2000-01-01`);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.slots, []);
    });

    it('неверная дата: 400', async () => {
      for (const d of ['завтра', '2026-13-01', '2026-02-30', '15.12.2026']) {
        const r = await get(`/api/fields/${field.id}/slots?date=${encodeURIComponent(d)}`);
        assert.equal(r.status, 400, d);
      }
    });

    it('поле не найдено: 404', async () => {
      assert.equal((await get('/api/fields/999999999/slots')).status, 404);
      assert.equal((await get(`/api/fields/${inactiveFieldId}/slots`)).status, 404);
    });

    it('забронированный и закрытый слоты не показываются', async () => {
      const { rows: [booked] } = await pool.query(
        `INSERT INTO slots (field_id, start_time, end_time, price)
         VALUES ($1, now() + interval '30 days', now() + interval '30 days 1 hour', 500) RETURNING id`,
        [field.id],
      );
      const { rows: [blocked] } = await pool.query(
        `INSERT INTO slots (field_id, start_time, end_time, price, is_blocked)
         VALUES ($1, now() + interval '31 days', now() + interval '31 days 1 hour', 500, true) RETURNING id`,
        [field.id],
      );
      slotsToClean.push(booked.id, blocked.id);

      let ids = (await get(`/api/fields/${field.id}/slots`)).body.slots.map((s) => s.id);
      assert.ok(ids.includes(booked.id));
      assert.ok(!ids.includes(blocked.id));

      await pool.query('INSERT INTO bookings (user_id, slot_id, total_price) VALUES ($1, $2, 500)', [bookedUserId, booked.id]);
      ids = (await get(`/api/fields/${field.id}/slots`)).body.slots.map((s) => s.id);
      assert.ok(!ids.includes(booked.id));
    });
  });
});
