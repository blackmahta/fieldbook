// Тесты создания и изменения полей (POST/PUT /api/fields). Нужна БД с db/schema.sql.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');

const SECRET = 'test-secret-for-integration-tests';

describe('API управления полями', () => {
  let pool, server, base;
  const ids = { admin: 0, owner: 0, player: 0, other: 0 };
  const created = [];

  const token = (id, role) => jwt.sign({ sub: String(id), role }, SECRET, { algorithm: 'HS256', expiresIn: '1h' });
  const call = async (method, path, body, tok) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const valid = { name: 'Тест: Бишкек Арена', sport: 'football', district: 'Центр', address: 'пр. Чуй, 1', pricePerHour: 1700, latitude: 42.8746, longitude: 74.5698 };

  before(async () => {
    pool = createPool();
    server = createApp({ pool, jwtSecret: SECRET }).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [key, email] of [['admin', 'admin@example.com'], ['owner', 'owner@example.com'], ['player', 'player@example.com']]) {
      ids[key] = (await pool.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id;
    }
    ids.other = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role) VALUES ('Другой владелец', 'other-owner-test@example.com', 'x', 'owner') RETURNING id`,
    )).rows[0].id;
  });

  after(async () => {
    await pool.query('DELETE FROM fields WHERE id = ANY($1)', [created]); // слоты удалятся каскадом
    await pool.query('DELETE FROM users WHERE id = $1', [ids.other]);
    await new Promise((r) => server.close(r));
    await pool.end();
  });

  it('POST: без токена 401, игроку 403', async () => {
    assert.equal((await call('POST', '/api/fields', valid)).status, 401);
    assert.equal((await call('POST', '/api/fields', valid, token(ids.player, 'player'))).status, 403);
  });

  it('POST: владелец создаёт поле, координаты и слоты на 14 дней сохраняются', async () => {
    const r = await call('POST', '/api/fields', valid, token(ids.owner, 'owner'));
    assert.equal(r.status, 201);
    created.push(r.body.field.id);
    assert.equal(r.body.field.latitude, 42.8746);
    assert.equal(r.body.field.longitude, 74.5698);
    assert.equal(r.body.field.ownerId, Number(ids.owner));

    const { rows: [s] } = await pool.query(
      `SELECT count(*)::int AS n, count(DISTINCT (start_time AT TIME ZONE 'Asia/Bishkek')::date)::int AS days,
              min(to_char(start_time AT TIME ZONE 'Asia/Bishkek', 'HH24')) AS first_h,
              max(to_char(start_time AT TIME ZONE 'Asia/Bishkek', 'HH24')) AS last_h,
              min(price) AS pmin, bool_and(start_time > now()) AS future
         FROM slots WHERE field_id = $1`, [r.body.field.id]);
    assert.ok(s.days >= 14 && s.days <= 15, `дней: ${s.days}`);
    assert.ok(s.n > 14 * 12, `слотов: ${s.n}`);
    assert.equal(s.first_h, '08');
    assert.equal(s.last_h, '21');
    assert.equal(Number(s.pmin), 1700);
    assert.equal(s.future, true);

    // Поле видно в каталоге, а слоты доступны для брони
    const list = await call('GET', '/api/fields');
    assert.ok(list.body.fields.some((f) => f.id === r.body.field.id));
    const slots = await call('GET', `/api/fields/${r.body.field.id}/slots`);
    assert.ok(slots.body.slots.length > 100);
  });

  it('POST: поле без координат допустимо (null)', async () => {
    const { latitude, longitude, ...noCoords } = valid;
    const r = await call('POST', '/api/fields', { ...noCoords, name: 'Тест: без точки' }, token(ids.admin, 'admin'));
    assert.equal(r.status, 201);
    created.push(r.body.field.id);
    assert.equal(r.body.field.latitude, null);
    assert.equal(r.body.field.longitude, null);
  });

  it('POST: валидация', async () => {
    const tok = token(ids.owner, 'owner');
    const bad = [
      { ...valid, name: 'a' },
      { ...valid, name: undefined },
      { ...valid, sport: 'chess' },
      { ...valid, pricePerHour: -1 },
      { ...valid, pricePerHour: 'abc' },
      { ...valid, pricePerHour: '' },
      { ...valid, latitude: 91 },
      { ...valid, longitude: 181 },
      { ...valid, latitude: 42.8, longitude: undefined }, // только одна координата
      { ...valid, latitude: 'x' },
      { ...valid, address: '' },
    ];
    for (const body of bad) {
      const r = await call('POST', '/api/fields', body, tok);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.body.error.code, 'validation_error');
    }
  });

  it('POST: имя с HTML сохраняется как текст, а владелец берётся из токена', async () => {
    const r = await call('POST', '/api/fields', { ...valid, name: '<b>Тест</b> XSS', ownerId: ids.admin }, token(ids.owner, 'owner'));
    assert.equal(r.status, 201);
    created.push(r.body.field.id);
    assert.equal(r.body.field.name, '<b>Тест</b> XSS');
    assert.equal(r.body.field.ownerId, Number(ids.owner)); // ownerId из тела игнорируется
  });

  it('PUT: владелец меняет своё поле, частично', async () => {
    const id = created[0];
    const r = await call('PUT', `/api/fields/${id}`, { address: 'ул. Токтогула, 5', latitude: 42.87, longitude: 74.6 }, token(ids.owner, 'owner'));
    assert.equal(r.status, 200);
    assert.equal(r.body.field.address, 'ул. Токтогула, 5');
    assert.equal(r.body.field.latitude, 42.87);
    assert.equal(r.body.field.name, valid.name); // остальное не тронуто
  });

  it('PUT: можно убрать точку (null), чужой владелец получает 403, админ может', async () => {
    const id = created[0];
    const clear = await call('PUT', `/api/fields/${id}`, { latitude: null, longitude: null }, token(ids.owner, 'owner'));
    assert.equal(clear.status, 200);
    assert.equal(clear.body.field.latitude, null);

    const foreign = await call('PUT', `/api/fields/${id}`, { name: 'Взлом' }, token(ids.other, 'owner'));
    assert.equal(foreign.status, 403);
    const player = await call('PUT', `/api/fields/${id}`, { name: 'Взлом' }, token(ids.player, 'player'));
    assert.equal(player.status, 403);
    const admin = await call('PUT', `/api/fields/${id}`, { name: 'Админ правка' }, token(ids.admin, 'admin'));
    assert.equal(admin.status, 200);
    assert.equal(admin.body.field.name, 'Админ правка');
  });

  it('PUT: 404, пустой запрос, плохие данные, без токена', async () => {
    const tok = token(ids.owner, 'owner');
    assert.equal((await call('PUT', '/api/fields/99999999', { name: 'Тест Тест' }, tok)).status, 404);
    assert.equal((await call('PUT', '/api/fields/abc', { name: 'Тест Тест' }, tok)).status, 400);
    assert.equal((await call('PUT', `/api/fields/${created[0]}`, {}, tok)).status, 400);
    assert.equal((await call('PUT', `/api/fields/${created[0]}`, { sport: 'chess' }, tok)).status, 400);
    assert.equal((await call('PUT', `/api/fields/${created[0]}`, { latitude: 42 }, tok)).status, 400);
    assert.equal((await call('PUT', `/api/fields/${created[0]}`, { name: 'Тест Тест' })).status, 401);
  });
});
