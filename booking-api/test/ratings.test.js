// Рейтинг игроков (/api/games/:id/ratings). Нужна БД со schema.sql (таблица player_ratings).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');

const SECRET = 'test-secret-for-integration-tests';
const sign = (id) => jwt.sign({ sub: String(id), role: 'player' }, SECRET, { algorithm: 'HS256', expiresIn: '5m' });

describe('Рейтинг игроков', () => {
  let pool, server, base, fieldId;
  const users = {};
  const userIds = [];
  const gameIds = [];

  const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  async function makeUser(name) {
    const { rows: [u] } = await pool.query(
      `INSERT INTO users (full_name, email, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
      [`${name} Тестов`, `rating-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`],
    );
    userIds.push(u.id);
    users[name] = { id: Number(u.id), token: sign(u.id) };
  }

  // Игра напрямую в БД: прошедшая (finished), будущая (open) или отменённая; игроки записаны сразу.
  async function makeGame(organizer, players, { when = 'past', status = 'open' } = {}) {
    const [from, to] = when === 'past' ? ['-3 hours', '-2 hours'] : ['+2 days', '+2 days 1 hour'];
    const { rows: [g] } = await pool.query(
      `INSERT INTO games (organizer_id, field_id, starts_at, ends_at, format, players_total, players_have,
                          level, contact_type, contact_value, total_price, status, cancelled_at)
       VALUES ($1, $2, now() + $3::interval, now() + $4::interval, 5, 10, 2, 'amateur', 'telegram', 'ivan_test', 2500,
               $5::game_status, CASE WHEN $5 = 'cancelled' THEN now() END)
       RETURNING id`,
      [organizer.id, fieldId, from, to, status],
    );
    gameIds.push(g.id);
    for (const p of players) await pool.query('INSERT INTO game_players (game_id, user_id) VALUES ($1, $2)', [g.id, p.id]);
    return Number(g.id);
  }

  const rate = (gameId, who, targetId, stars) =>
    call('POST', `/api/games/${gameId}/ratings`, { token: who.token, body: { userId: targetId, stars } });

  before(async () => {
    pool = createPool();
    server = createApp({ pool, jwtSecret: SECRET }).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    const { rows: [f] } = await pool.query('SELECT id FROM fields WHERE is_active ORDER BY id LIMIT 1');
    fieldId = f.id;
    for (const n of ['org', 'a', 'b', 'outsider']) await makeUser(n);
  });

  after(async () => {
    await pool.query('DELETE FROM games WHERE id = ANY($1)', [gameIds]); // оценки удалятся каскадом
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
    await new Promise((r) => server.close(r));
    await pool.end();
  });

  it('участник оценивает другого участника после игры, рейтинг считается', async () => {
    const { org, a, b } = users;
    const id = await makeGame(org, [a, b]);
    assert.equal((await rate(id, a, b.id, 5)).status, 201);
    const r = await rate(id, org, b.id, 4);
    assert.equal(r.status, 201);

    const bInfo = r.body.game.participants.find((p) => p.id === b.id);
    assert.equal(bInfo.ratingAvg, 4.5);
    assert.equal(bInfo.ratingCount, 2);
    assert.equal(bInfo.myStars, 4);
    assert.equal(bInfo.canRate, false); // уже оценён мной
    const aInfo = r.body.game.participants.find((p) => p.id === a.id);
    assert.equal(aInfo.canRate, true);
    assert.equal(r.body.game.participants[0].isOrganizer, true);
    assert.equal(r.body.game.participants.find((p) => p.id === org.id).isMe, true);
  });

  it('повторная оценка того же игрока: 409, оценка не меняется', async () => {
    const { org, a } = users;
    const id = await makeGame(org, [a]);
    assert.equal((await rate(id, a, org.id, 3)).status, 201);
    const again = await rate(id, a, org.id, 5);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'already_rated');
    const { rows } = await pool.query('SELECT stars FROM player_ratings WHERE game_id = $1', [id]);
    assert.deepEqual(rows.map((r) => r.stars), [3]);
  });

  it('до окончания игры оценить нельзя', async () => {
    const { org, a } = users;
    const id = await makeGame(org, [a], { when: 'future' });
    const r = await rate(id, a, org.id, 5);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'game_not_finished');
    const d = await call('GET', `/api/games/${id}`, { token: a.token });
    assert.ok(d.body.game.participants.every((p) => p.canRate === false));
  });

  it('отменённую игру оценить нельзя', async () => {
    const { org, a } = users;
    const id = await makeGame(org, [a], { status: 'cancelled' });
    const r = await rate(id, a, org.id, 5);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'game_cancelled');
  });

  it('себя оценить нельзя', async () => {
    const { org, a } = users;
    const id = await makeGame(org, [a]);
    const r = await rate(id, a, a.id, 5);
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'self_rating');
  });

  it('посторонний не может оценивать и не может быть оценён', async () => {
    const { org, a, outsider } = users;
    const id = await makeGame(org, [a]);
    const byOutsider = await rate(id, outsider, a.id, 1);
    assert.equal(byOutsider.status, 404);
    assert.equal(byOutsider.body.error.code, 'game_not_found');
    const ofOutsider = await rate(id, a, outsider.id, 1);
    assert.equal(ofOutsider.status, 404);
    assert.equal(ofOutsider.body.error.code, 'player_not_found');
    const { rows } = await pool.query('SELECT 1 FROM player_ratings WHERE game_id = $1', [id]);
    assert.equal(rows.length, 0);
  });

  it('проверка входных данных и входа', async () => {
    const { org, a } = users;
    const id = await makeGame(org, [a]);
    for (const stars of [0, 6, 2.5, '5; DROP TABLE users', null, undefined]) {
      const r = await rate(id, a, org.id, stars);
      assert.equal(r.status, 400, `stars=${String(stars)}`);
    }
    assert.equal((await rate(id, a, 'abc', 5)).status, 400);
    assert.equal((await call('POST', `/api/games/${id}/ratings`, { body: { userId: org.id, stars: 5 } })).status, 401);
  });

  it('гость видит рейтинг, но не может оценивать; рейтинг складывается по всем играм', async () => {
    const { org, a, b } = users;
    const g1 = await makeGame(org, [a, b]);
    const g2 = await makeGame(org, [a, b]);
    await rate(g1, a, b.id, 5);
    await rate(g2, a, b.id, 3);
    const guest = await call('GET', `/api/games/${g2}`);
    assert.equal(guest.status, 200);
    const bInfo = guest.body.game.participants.find((p) => p.id === b.id);
    assert.ok(bInfo.ratingCount >= 2);
    assert.ok(guest.body.game.participants.every((p) => p.canRate === false && p.myStars === null));
    assert.ok(Array.isArray(guest.body.game.players)); // старое поле на месте
  });
});
