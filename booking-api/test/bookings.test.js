// Интеграционные тесты на настоящем PostgreSQL.
// Нужна БД с загруженным db/schema.sql (в нём есть тестовые пользователи и поля):
//   DATABASE_URL=postgres://... npm test
// Тесты создают свои слоты (±40 дней от сегодня) и удаляют их за собой.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');

const SECRET = 'test-secret-for-integration-tests';
const tokenFor = (id, role) =>
  jwt.sign({ sub: String(id), role }, SECRET, { algorithm: 'HS256', expiresIn: '5m' });

describe('API бронирования', () => {
  let pool, server, base;
  let admin, owner, player, player2; // { id, token }
  let fieldId;
  const slotIds = [];
  let extraUserId;
  let counter = 0;

  async function api(method, path, { as, body } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(as ? { authorization: `Bearer ${as.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  // direction: 1 = будущий слот, -1 = прошедший
  async function makeSlot({ direction = 1, blocked = false, price = 1500 } = {}) {
    counter += 1;
    const sign = direction > 0 ? '+' : '-';
    const { rows: [s] } = await pool.query(
      `INSERT INTO slots (field_id, start_time, end_time, price, is_blocked)
       VALUES ($1,
               now() ${sign} interval '40 days' ${sign} make_interval(hours => $2::int),
               now() ${sign} interval '40 days' ${sign} make_interval(hours => $2::int) + interval '1 hour',
               $3, $4)
       RETURNING id`,
      [fieldId, counter, price, blocked],
    );
    slotIds.push(s.id);
    return s.id;
  }

  before(async () => {
    pool = createPool();
    const app = createApp({ pool, jwtSecret: SECRET });
    server = app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    const byEmail = async (email) => {
      const { rows: [u] } = await pool.query('SELECT id, role FROM users WHERE email = $1', [email]);
      assert.ok(u, `В БД нет пользователя ${email}: загрузите db/schema.sql`);
      return { id: u.id, token: tokenFor(u.id, u.role) };
    };
    admin = await byEmail('admin@example.com');
    owner = await byEmail('owner@example.com');
    player = await byEmail('player@example.com');

    const { rows: [u2] } = await pool.query(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ('Второй игрок', 'test-player2-' || md5(random()::text) || '@example.com', 'x')
       RETURNING id`,
    );
    extraUserId = u2.id;
    player2 = { id: u2.id, token: tokenFor(u2.id, 'player') };

    const { rows: [f] } = await pool.query('SELECT id FROM fields WHERE owner_id = $1 LIMIT 1', [owner.id]);
    fieldId = f.id;
  });

  after(async () => {
    await pool.query('DELETE FROM bookings WHERE slot_id = ANY($1)', [slotIds]);
    await pool.query('DELETE FROM slots WHERE id = ANY($1)', [slotIds]);
    await pool.query('DELETE FROM users WHERE id = $1', [extraUserId]);
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  });

  describe('авторизация и валидация', () => {
    it('без токена: 401', async () => {
      const r = await api('POST', '/api/bookings', { body: { slotId: 1 } });
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'unauthorized');
    });

    it('токен, подписанный чужим секретом: 401', async () => {
      const forged = jwt.sign({ sub: '1', role: 'admin' }, 'other-secret-other-secret', { algorithm: 'HS256' });
      const r = await api('POST', '/api/bookings', { as: { token: forged }, body: { slotId: 1 } });
      assert.equal(r.status, 401);
    });

    it('неверный slotId: 400', async () => {
      for (const slotId of ['abc', -1, 0, 1.5, null, undefined, {}]) {
        const r = await api('POST', '/api/bookings', { as: player, body: { slotId } });
        assert.equal(r.status, 400, `slotId=${JSON.stringify(slotId)}`);
        assert.equal(r.body.error.code, 'validation_error');
      }
    });

    it('сломанный JSON: 400', async () => {
      const res = await fetch(`${base}/api/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${player.token}` },
        body: '{"slotId": ',
      });
      assert.equal(res.status, 400);
      assert.equal((await res.json()).error.code, 'invalid_json');
    });

    it('несуществующий слот: 404', async () => {
      const r = await api('POST', '/api/bookings', { as: player, body: { slotId: 999999999 } });
      assert.equal(r.status, 404);
      assert.equal(r.body.error.code, 'slot_not_found');
    });
  });

  describe('создание брони', () => {
    it('свободный слот: 201, цена берётся из слота, слот пропадает из available_slots', async () => {
      const slotId = await makeSlot({ price: 1750 });
      const r = await api('POST', '/api/bookings', { as: player, body: { slotId } });
      assert.equal(r.status, 201);
      assert.equal(r.body.booking.status, 'confirmed');
      assert.equal(r.body.booking.userId, player.id);
      assert.equal(r.body.booking.slotId, slotId);
      assert.equal(r.body.booking.totalPrice, 1750);

      const { rowCount } = await pool.query('SELECT 1 FROM available_slots WHERE slot_id = $1', [slotId]);
      assert.equal(rowCount, 0);
    });

    it('slotId строкой с числом тоже подходит', async () => {
      const slotId = await makeSlot();
      const r = await api('POST', '/api/bookings', { as: player, body: { slotId: String(slotId) } });
      assert.equal(r.status, 201);
    });

    it('занятый слот: 409 slot_taken (и тем же пользователем, и другим)', async () => {
      const slotId = await makeSlot();
      assert.equal((await api('POST', '/api/bookings', { as: player, body: { slotId } })).status, 201);
      for (const who of [player, player2]) {
        const r = await api('POST', '/api/bookings', { as: who, body: { slotId } });
        assert.equal(r.status, 409);
        assert.equal(r.body.error.code, 'slot_taken');
      }
    });

    it('закрытый владельцем слот: 409 slot_unavailable', async () => {
      const slotId = await makeSlot({ blocked: true });
      const r = await api('POST', '/api/bookings', { as: player, body: { slotId } });
      assert.equal(r.status, 409);
      assert.equal(r.body.error.code, 'slot_unavailable');
    });

    it('слот в прошлом: 409 slot_in_past', async () => {
      const slotId = await makeSlot({ direction: -1 });
      const r = await api('POST', '/api/bookings', { as: player, body: { slotId } });
      assert.equal(r.status, 409);
      assert.equal(r.body.error.code, 'slot_in_past');
    });

    it('гонка: 12 одновременных запросов на один слот дают ровно одну бронь', async () => {
      const slotId = await makeSlot();
      const users = [player, player2, owner, admin];
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          api('POST', '/api/bookings', { as: users[i % users.length], body: { slotId } }),
        ),
      );

      const created = results.filter((r) => r.status === 201);
      const conflicts = results.filter((r) => r.status === 409);
      assert.equal(created.length, 1, 'должна быть ровно одна успешная бронь');
      assert.equal(conflicts.length, 11);
      assert.ok(conflicts.every((r) => r.body.error.code === 'slot_taken'));

      const { rows: [{ n }] } = await pool.query(
        `SELECT count(*)::int AS n FROM bookings WHERE slot_id = $1 AND status = 'confirmed'`,
        [slotId],
      );
      assert.equal(n, 1);
    });
  });

  describe('отмена брони', () => {
    async function book(who, slotId) {
      const r = await api('POST', '/api/bookings', { as: who, body: { slotId } });
      assert.equal(r.status, 201);
      return r.body.booking.id;
    }

    it('автор отменяет: 200, слот снова свободен и его можно забронировать заново', async () => {
      const slotId = await makeSlot();
      const id = await book(player, slotId);

      const r = await api('POST', `/api/bookings/${id}/cancel`, { as: player });
      assert.equal(r.status, 200);
      assert.equal(r.body.booking.status, 'cancelled');
      assert.ok(r.body.booking.cancelledAt);

      const { rowCount } = await pool.query('SELECT 1 FROM available_slots WHERE slot_id = $1', [slotId]);
      assert.equal(rowCount, 1);

      const again = await api('POST', '/api/bookings', { as: player2, body: { slotId } });
      assert.equal(again.status, 201);
    });

    it('повторная отмена: 409 already_cancelled', async () => {
      const id = await book(player, await makeSlot());
      assert.equal((await api('POST', `/api/bookings/${id}/cancel`, { as: player })).status, 200);
      const r = await api('POST', `/api/bookings/${id}/cancel`, { as: player });
      assert.equal(r.status, 409);
      assert.equal(r.body.error.code, 'already_cancelled');
    });

    it('чужая бронь: 404, бронь остаётся подтверждённой', async () => {
      const id = await book(player, await makeSlot());
      const r = await api('POST', `/api/bookings/${id}/cancel`, { as: player2 });
      assert.equal(r.status, 404);
      assert.equal(r.body.error.code, 'booking_not_found');
      const { rows: [b] } = await pool.query('SELECT status FROM bookings WHERE id = $1', [id]);
      assert.equal(b.status, 'confirmed');
    });

    it('владелец поля может отменить бронь на своём поле', async () => {
      const id = await book(player, await makeSlot());
      const r = await api('POST', `/api/bookings/${id}/cancel`, { as: owner });
      assert.equal(r.status, 200);
    });

    it('несуществующая бронь: 404; неверный id: 400', async () => {
      assert.equal((await api('POST', '/api/bookings/999999999/cancel', { as: player })).status, 404);
      assert.equal((await api('POST', '/api/bookings/abc/cancel', { as: player })).status, 400);
    });

    it('слот уже начался: игрок не может отменить (409 too_late), админ может', async () => {
      const slotId = await makeSlot({ direction: -1, price: 900 });
      // бронь на прошедший слот создаём напрямую в БД: через API это запрещено
      const { rows: [b] } = await pool.query(
        'INSERT INTO bookings (user_id, slot_id, total_price) VALUES ($1, $2, 900) RETURNING id',
        [player.id, slotId],
      );

      const denied = await api('POST', `/api/bookings/${b.id}/cancel`, { as: player });
      assert.equal(denied.status, 409);
      assert.equal(denied.body.error.code, 'too_late');

      const byAdmin = await api('POST', `/api/bookings/${b.id}/cancel`, { as: admin });
      assert.equal(byAdmin.status, 200);
    });
  });

  describe('мои бронирования', () => {
    it('возвращает только брони текущего пользователя', async () => {
      const slotId = await makeSlot();
      const booked = await api('POST', '/api/bookings', { as: player2, body: { slotId } });
      assert.equal(booked.status, 201);

      const mine = await api('GET', '/api/bookings/my', { as: player2 });
      assert.equal(mine.status, 200);
      assert.ok(mine.body.bookings.length >= 1);
      assert.ok(mine.body.bookings.every((b) => b.userId === player2.id));
      const found = mine.body.bookings.find((b) => b.id === booked.body.booking.id);
      assert.ok(found.field.name);
      assert.ok(found.startTime);
    });
  });
});
