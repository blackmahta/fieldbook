// Бронь нескольких слотов подряд (POST /api/bookings с slotIds). Нужна БД с db/schema.sql.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');

const SECRET = 'test-secret-for-integration-tests';

describe('Бронь нескольких слотов', () => {
  let pool, server, base, token, playerId, token2, fieldA, fieldB;
  const slotIds = [];
  let day = 100; // отдельные «дни», чтобы не пересекаться с другими тестами

  const post = async (body, tok = token) => {
    const res = await fetch(`${base}/api/bookings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  // n подряд идущих часовых слотов; prices[i] — цена i-го слота
  async function makeRun(fieldId, prices, { gapAfter = null } = {}) {
    day += 1;
    const ids = [];
    for (let i = 0; i < prices.length; i += 1) {
      const startH = i + (gapAfter !== null && i > gapAfter ? 1 : 0); // пропуск часа после gapAfter
      const { rows: [s] } = await pool.query(
        `INSERT INTO slots (field_id, start_time, end_time, price)
         VALUES ($1, date_trunc('hour', now()) + make_interval(days => $2::int, hours => $3::int),
                     date_trunc('hour', now()) + make_interval(days => $2::int, hours => $3::int + 1), $4)
         RETURNING id`,
        [fieldId, day, startH, prices[i]],
      );
      ids.push(s.id);
      slotIds.push(s.id);
    }
    return ids;
  }

  before(async () => {
    pool = createPool();
    server = createApp({ pool, jwtSecret: SECRET }).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    ({ rows: [{ id: playerId }] } = await pool.query(`SELECT id FROM users WHERE email = 'player@example.com'`));
    const { rows: fields } = await pool.query('SELECT id FROM fields WHERE is_active ORDER BY id LIMIT 2');
    [{ id: fieldA }, { id: fieldB }] = fields;
    token = jwt.sign({ sub: String(playerId), role: 'player' }, SECRET, { algorithm: 'HS256', expiresIn: '5m' });
    token2 = jwt.sign({ sub: String((await pool.query(`SELECT id FROM users WHERE email = 'owner@example.com'`)).rows[0].id), role: 'owner' }, SECRET, { algorithm: 'HS256', expiresIn: '5m' });
  });

  after(async () => {
    await pool.query('DELETE FROM bookings WHERE slot_id = ANY($1)', [slotIds]);
    await pool.query('DELETE FROM slots WHERE id = ANY($1)', [slotIds]);
    await new Promise((r) => server.close(r));
    await pool.end();
  });

  it('3 слота подряд с разными тарифами: сумма считается на сервере', async () => {
    const ids = await makeRun(fieldA, [1500, 1500, 2000]); // два дневных и один вечерний
    const r = await post({ slotIds: [ids[2], ids[0], ids[1]] }); // порядок в запросе не важен
    assert.equal(r.status, 201);
    assert.equal(r.body.bookings.length, 3);
    assert.equal(r.body.totalPrice, 5000);
    assert.deepEqual(r.body.bookings.map((b) => b.slotId), ids); // по времени
    assert.equal(r.body.booking.id, r.body.bookings[0].id);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE slot_id = ANY($1) AND status = 'confirmed'`, [ids]);
    assert.equal(rows[0].n, 3);
  });

  it('дробная сумма не теряет копейки', async () => {
    const ids = await makeRun(fieldA, [100.1, 200.2]);
    const r = await post({ slotIds: ids });
    assert.equal(r.status, 201);
    assert.equal(r.body.totalPrice, 300.3);
  });

  it('слоты с пропуском не бронируются: 400 и ничего не создаётся', async () => {
    const ids = await makeRun(fieldA, [1000, 1000, 1000], { gapAfter: 0 });
    const r = await post({ slotIds: ids });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'slots_not_consecutive');
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM bookings WHERE slot_id = ANY($1)', [ids]);
    assert.equal(rows[0].n, 0);
  });

  it('слоты разных полей: 400', async () => {
    const [a] = await makeRun(fieldA, [1000]);
    day -= 1; // тот же день и час, но другое поле
    const [b] = await makeRun(fieldB, [1000]);
    const r = await post({ slotIds: [a, b] });
    assert.equal(r.status, 400);
  });

  it('атомарность: если один слот занят, не бронируется ни один (409)', async () => {
    const ids = await makeRun(fieldA, [1000, 1000, 1000]);
    assert.equal((await post({ slotId: ids[1] }, token2)).status, 201); // средний занят другим
    const r = await post({ slotIds: ids });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'slot_taken');
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE slot_id = ANY($1) AND user_id = $2`, [ids, playerId]);
    assert.equal(rows[0].n, 0);
  });

  it('параллельные брони одного диапазона: выигрывает ровно одна', async () => {
    const ids = await makeRun(fieldA, [1000, 1000]);
    const results = await Promise.all(Array.from({ length: 8 }, () => post({ slotIds: ids })));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.ok(results.every((r) => r.status === 201 || r.status === 409));
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE slot_id = ANY($1) AND status = 'confirmed'`, [ids]);
    assert.equal(rows[0].n, 2);
  });

  it('валидация slotIds', async () => {
    const [a] = await makeRun(fieldA, [1000]);
    for (const body of [
      { slotIds: [] },
      { slotIds: 'abc' },
      { slotIds: [a, a] },
      { slotIds: ['x'] },
      { slotIds: [-1] },
      { slotIds: Array.from({ length: 9 }, (_, i) => i + 1) },
      {},
    ]) {
      const r = await post(body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    assert.equal((await post({ slotIds: [999999999] })).status, 404);
  });

  it('старый формат { slotId } работает как раньше', async () => {
    const [a] = await makeRun(fieldA, [1234]);
    const r = await post({ slotId: a });
    assert.equal(r.status, 201);
    assert.equal(r.body.booking.totalPrice, 1234);
    assert.equal(r.body.totalPrice, 1234);
  });
});
