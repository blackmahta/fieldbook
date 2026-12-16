// Сборы на игру (/api/games). Нужна БД со schema.sql (в ней уже есть таблицы games).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');
const { normalizeContact, shortName } = require('../src/games');

const SECRET = 'test-secret-for-integration-tests';
const sign = (id, role = 'player') => jwt.sign({ sub: String(id), role }, SECRET, { algorithm: 'HS256', expiresIn: '5m' });

describe('нормализация контактов и имён', () => {
  it('telegram: убирает @ и t.me, проверяет формат', () => {
    assert.equal(normalizeContact('telegram', '@ivan_bishkek'), 'ivan_bishkek');
    assert.equal(normalizeContact('telegram', 'https://t.me/ivan_bishkek'), 'ivan_bishkek');
    assert.throws(() => normalizeContact('telegram', 'ab'), /Telegram/);
    assert.throws(() => normalizeContact('telegram', 'https://evil.example.com/x'), /Telegram/);
    assert.throws(() => normalizeContact('telegram', '1ivan_bishkek'), /Telegram/);
  });
  it('телефон и WhatsApp: только цифры, хранится как +цифры', () => {
    assert.equal(normalizeContact('phone', '+996 (555) 123-456'), '+996555123456');
    assert.equal(normalizeContact('whatsapp', '0555123456'), '+0555123456');
    assert.throws(() => normalizeContact('phone', '12345'), /Телефон/);
    assert.throws(() => normalizeContact('phone', '+996 555 abc 456'), /Телефон/);
    assert.throws(() => normalizeContact('viber', '+996555123456'), /contactType/);
  });
  it('shortName не показывает полное имя', () => {
    assert.equal(shortName('Иван Петров'), 'Иван П.');
    assert.equal(shortName('Иван'), 'Иван');
    assert.equal(shortName(''), 'Игрок');
  });
});

describe('Сборы на игру', () => {
  let pool, server, base, fieldA, fieldB;
  const users = {};            // имя -> { id, token }
  const slotIds = [];
  const userIds = [];
  const gameIds = [];
  let day = 300;               // свои «дни», чтобы не пересекаться с другими тестами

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
      [`${name} Тестов`, `games-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`],
    );
    userIds.push(u.id);
    users[name] = { id: Number(u.id), token: sign(u.id) };
    return users[name];
  }

  // Часовые слоты подряд с заданными ценами и бронь на них от имени user. Возвращает id броней.
  async function makeBookings(user, prices, { field = fieldA, offsetHours = 0 } = {}) {
    day += 1;
    const ids = [];
    for (let i = 0; i < prices.length; i += 1) {
      const { rows: [s] } = await pool.query(
        `INSERT INTO slots (field_id, start_time, end_time, price)
         VALUES ($1, date_trunc('hour', now()) + make_interval(days => $2::int, hours => $3::int),
                     date_trunc('hour', now()) + make_interval(days => $2::int, hours => $3::int + 1), $4)
         RETURNING id`,
        [field, day, i + offsetHours, prices[i]],
      );
      slotIds.push(s.id);
      ids.push(s.id);
    }
    const r = await call('POST', '/api/bookings', { token: user.token, body: { slotIds: ids } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.bookings.map((b) => b.id);
  }

  const validBody = (bookingIds, over = {}) => ({
    bookingIds, format: 5, playersHave: 6, level: 'amateur',
    comment: 'Нужен вратарь', contactType: 'telegram', contactValue: '@ivan_bishkek', ...over,
  });

  async function makeGame(user, prices = [1500, 1000], over = {}) {
    const bookingIds = await makeBookings(user, prices);
    const r = await call('POST', '/api/games', { token: user.token, body: validBody(bookingIds, over) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    gameIds.push(r.body.game.id);
    return { game: r.body.game, bookingIds };
  }

  before(async () => {
    pool = createPool();
    server = createApp({ pool, jwtSecret: SECRET }).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    const { rows } = await pool.query('SELECT id FROM fields WHERE is_active ORDER BY id LIMIT 2');
    [{ id: fieldA }, { id: fieldB }] = rows;
    for (const n of ['org', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'other']) await makeUser(n);
  });

  after(async () => {
    await pool.query('DELETE FROM games WHERE organizer_id = ANY($1)', [userIds]);
    await pool.query('DELETE FROM bookings WHERE slot_id = ANY($1)', [slotIds]);
    await pool.query('DELETE FROM slots WHERE id = ANY($1)', [slotIds]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
    await new Promise((r) => server.close(r));
    await pool.end();
  });

  // ---------- создание ----------

  it('создаёт сбор: время и цена из броней, доля с человека округляется вверх', async () => {
    const { game } = await makeGame(users.org, [1500, 1001], { format: 5, playersHave: 6 }); // 2501 сом, 10 игроков
    assert.equal(game.totalPrice, 2501);
    assert.equal(game.pricePerPlayer, 251); // ceil(250.1)
    assert.equal(game.playersTotal, 10);
    assert.equal(game.playersCount, 6);
    assert.equal(game.spotsLeft, 4);
    assert.equal(game.status, 'open');
    assert.equal(game.formatLabel, '5×5');
    assert.equal(game.levelLabel, 'Любители');
    assert.equal(game.isOrganizer, true);
    assert.equal(game.contact.value, 'ivan_bishkek');
    assert.equal(game.contact.url, 'https://t.me/ivan_bishkek');
    assert.equal(game.field.id, Number(fieldA));
    assert.equal(game.organizer.name, 'org Т.');
    const ms = new Date(game.endsAt) - new Date(game.startsAt);
    assert.equal(ms, 2 * 3600 * 1000);
  });

  it('формат 7×7: 14 игроков, доля считается от 14', async () => {
    const { game } = await makeGame(users.org, [1400], { format: 7, playersHave: 10, contactType: 'phone', contactValue: '+996 555 123 456' });
    assert.equal(game.playersTotal, 14);
    assert.equal(game.pricePerPlayer, 100);
    assert.equal(game.contact.value, '+996555123456');
    assert.equal(game.contact.url, 'tel:+996555123456');
  });

  it('WhatsApp-ссылка строится из номера', async () => {
    const { game } = await makeGame(users.org, [900], { contactType: 'whatsapp', contactValue: '+996 700 111 222' });
    assert.equal(game.contact.url, 'https://wa.me/996700111222');
  });

  it('комментарий необязателен, управляющие символы вычищаются', async () => {
    const { game } = await makeGame(users.org, [900], { comment: '  Привет\u0000\u0007 всем  ' });
    assert.equal(game.comment, 'Привет всем');
    const { game: g2 } = await makeGame(users.org, [900], { comment: '   ' });
    assert.equal(g2.comment, null);
  });

  it('проверка входных данных', async () => {
    const ids = await makeBookings(users.org, [800]);
    const t = users.org.token;
    const bad = async (over, code = 400) => {
      const r = await call('POST', '/api/games', { token: t, body: validBody(ids, over) });
      assert.equal(r.status, code, JSON.stringify(over) + ' -> ' + JSON.stringify(r.body));
      assert.equal(r.body.error.code, 'validation_error');
    };
    await bad({ format: 4 });
    await bad({ format: 9 });
    await bad({ format: '5x5' });
    await bad({ playersHave: 0 });
    await bad({ playersHave: 10 });          // не хватает ни одного места
    await bad({ playersHave: 2.5 });
    await bad({ level: 'pro' });
    await bad({ comment: 'я'.repeat(301) });
    await bad({ comment: 123 });
    await bad({ contactType: 'email' });
    await bad({ contactValue: 'https://evil.example.com' });
    await bad({ bookingIds: [] });
    await bad({ bookingIds: [ids[0], ids[0]] });
    await bad({ bookingIds: ['abc'] });
    const noBooking = await call('POST', '/api/games', { token: t, body: { ...validBody(ids), bookingIds: undefined } });
    assert.equal(noBooking.status, 400);
  });

  it('без входа 401', async () => {
    const r = await call('POST', '/api/games', { body: validBody([1]) });
    assert.equal(r.status, 401);
    assert.equal((await call('POST', '/api/games/1/join')).status, 401);
    assert.equal((await call('GET', '/api/games/mine')).status, 401);
  });

  it('чужая бронь и несуществующая: 404, одинаково', async () => {
    const ids = await makeBookings(users.p1, [800]);
    const mine = await call('POST', '/api/games', { token: users.other.token, body: validBody(ids) });
    assert.equal(mine.status, 404);
    assert.equal(mine.body.error.code, 'booking_not_found');
    const none = await call('POST', '/api/games', { token: users.other.token, body: validBody([999999999]) });
    assert.equal(none.status, 404);
  });

  it('отменённая бронь: 409', async () => {
    const ids = await makeBookings(users.org, [800]);
    await call('POST', `/api/bookings/${ids[0]}/cancel`, { token: users.org.token });
    const r = await call('POST', '/api/games', { token: users.org.token, body: validBody(ids) });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'booking_cancelled');
  });

  it('на одну бронь один сбор', async () => {
    const { bookingIds } = await makeGame(users.org, [800]);
    const r = await call('POST', '/api/games', { token: users.org.token, body: validBody(bookingIds) });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'game_exists');
  });

  it('брони с пропуском или на разных полях не объединяются', async () => {
    const a = await makeBookings(users.org, [800]);
    const b = await makeBookings(users.org, [800]);   // другой день
    let r = await call('POST', '/api/games', { token: users.org.token, body: validBody([a[0], b[0]]) });
    assert.equal(r.status, 400);
    const c = await makeBookings(users.org, [800], { field: fieldB });
    r = await call('POST', '/api/games', { token: users.org.token, body: validBody([a[0], c[0]]) });
    assert.equal(r.status, 400);
  });

  it('игру, которая уже началась, создать нельзя', async () => {
    const { rows: [s] } = await pool.query(
      `INSERT INTO slots (field_id, start_time, end_time, price)
       VALUES ($1, now() - interval '30 minutes', now() + interval '30 minutes', 500) RETURNING id`, [fieldA]);
    slotIds.push(s.id);
    const { rows: [b] } = await pool.query(
      `INSERT INTO bookings (user_id, slot_id, total_price) VALUES ($1, $2, 500) RETURNING id`, [users.org.id, s.id]);
    const r = await call('POST', '/api/games', { token: users.org.token, body: validBody([b.id]) });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'game_started');
  });

  // ---------- список и детали ----------

  it('список: гость видит игру, но не видит контакт; фильтры работают', async () => {
    const { game } = await makeGame(users.org, [700], { format: 8, playersHave: 3, level: 'advanced', contactValue: '@filter_check' });
    const list = await call('GET', '/api/games?format=8&level=advanced');
    const found = list.body.games.find((g) => g.id === game.id);
    assert.ok(found);
    assert.equal(found.contact, null);
    assert.equal(found.isOrganizer, false);
    assert.equal(found.canJoin, true);
    assert.ok(list.body.games.every((g) => g.format === 8 && g.level === 'advanced'));

    const asOrg = await call('GET', '/api/games?format=8&level=advanced', { token: users.org.token });
    assert.equal(asOrg.body.games.find((g) => g.id === game.id).contact.value, 'filter_check');

    const day = game.startsAt.slice(0, 10); // фильтр по местной дате: проверяем и совпадение, и отсутствие
    const local = await pool.query(`SELECT (starts_at AT TIME ZONE 'Asia/Bishkek')::date::text AS d FROM games WHERE id = $1`, [game.id]);
    const sameDay = await call('GET', `/api/games?date=${local.rows[0].d}&format=8`);
    assert.ok(sameDay.body.games.some((g) => g.id === game.id));
    const otherDay = await call('GET', '/api/games?date=2020-01-01');
    assert.equal(otherDay.body.games.length, 0);
    assert.ok(day.length === 10);

    const byField = await call('GET', `/api/games?fieldId=${fieldB}&format=8&level=advanced`);
    assert.ok(!byField.body.games.some((g) => g.id === game.id));
  });

  it('список: неверные фильтры дают 400, порядок по времени', async () => {
    for (const q of ['format=3', 'level=pro', 'date=2026-13-40', 'date=завтра', 'fieldId=abc']) {
      const r = await call('GET', `/api/games?${q}`);
      assert.equal(r.status, 400, q);
    }
    const all = await call('GET', '/api/games');
    const times = all.body.games.map((g) => new Date(g.startsAt).getTime());
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
  });

  it('детали игры; несуществующая 404, плохой id 400', async () => {
    const { game } = await makeGame(users.org, [700]);
    const r = await call('GET', `/api/games/${game.id}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.game.players, []);
    assert.equal((await call('GET', '/api/games/999999999')).status, 404);
    assert.equal((await call('GET', '/api/games/abc')).status, 400);
  });

  it('недействительный токен на открытых маршрутах считается гостем', async () => {
    const r = await call('GET', '/api/games', { token: 'garbage' });
    assert.equal(r.status, 200);
  });

  // ---------- запись ----------

  it('запись: место занимается, контакт открывается, имя в списке, повторно нельзя', async () => {
    const { game } = await makeGame(users.org, [700], { playersHave: 6 });
    const j = await call('POST', `/api/games/${game.id}/join`, { token: users.p1.token });
    assert.equal(j.status, 200);
    assert.equal(j.body.game.spotsLeft, 3);
    assert.equal(j.body.game.playersCount, 7);
    assert.equal(j.body.game.isJoined, true);
    assert.equal(j.body.game.canJoin, false);
    assert.equal(j.body.game.contact.value, 'ivan_bishkek');
    assert.deepEqual(j.body.game.players, ['p1 Т.']);

    const again = await call('POST', `/api/games/${game.id}/join`, { token: users.p1.token });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'already_joined');

    const stranger = await call('GET', `/api/games/${game.id}`, { token: users.other.token });
    assert.equal(stranger.body.game.contact, null);
    assert.equal(stranger.body.game.spotsLeft, 3);
  });

  it('организатор не может записаться на свою игру', async () => {
    const { game } = await makeGame(users.org, [700]);
    const r = await call('POST', `/api/games/${game.id}/join`, { token: users.org.token });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'organizer_cannot_join');
  });

  it('выход освобождает место и закрывает контакт; чужой выход 404', async () => {
    const { game } = await makeGame(users.org, [700], { playersHave: 6 });
    await call('POST', `/api/games/${game.id}/join`, { token: users.p1.token });
    assert.equal((await call('DELETE', `/api/games/${game.id}/join`, { token: users.p2.token })).status, 404);
    const out = await call('DELETE', `/api/games/${game.id}/join`, { token: users.p1.token });
    assert.equal(out.status, 200);
    assert.equal(out.body.game.spotsLeft, 4);
    assert.equal(out.body.game.isJoined, false);
    assert.equal(out.body.game.contact, null);
  });

  it('когда места кончились: «Команда собрана», запись закрыта; после выхода снова открыта', async () => {
    const { game } = await makeGame(users.org, [700], { playersHave: 8 }); // осталось 2 места
    assert.equal((await call('POST', `/api/games/${game.id}/join`, { token: users.p1.token })).status, 200);
    const last = await call('POST', `/api/games/${game.id}/join`, { token: users.p2.token });
    assert.equal(last.body.game.spotsLeft, 0);
    assert.equal(last.body.game.status, 'full');
    assert.equal(last.body.game.canJoin, false);

    const late = await call('POST', `/api/games/${game.id}/join`, { token: users.p3.token });
    assert.equal(late.status, 409);
    assert.equal(late.body.error.code, 'game_full');

    const listed = await call('GET', '/api/games?onlyFree=1');
    assert.ok(!listed.body.games.some((g) => g.id === game.id));
    const listedAll = await call('GET', '/api/games');
    assert.equal(listedAll.body.games.find((g) => g.id === game.id).status, 'full');

    await call('DELETE', `/api/games/${game.id}/join`, { token: users.p1.token });
    const reopened = await call('GET', `/api/games/${game.id}`);
    assert.equal(reopened.body.game.status, 'open');
    assert.equal((await call('POST', `/api/games/${game.id}/join`, { token: users.p3.token })).status, 200);
  });

  it('гонка за последнее место: выигрывает ровно один', async () => {
    const { game } = await makeGame(users.org, [700], { playersHave: 9 }); // одно место
    const racers = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    const results = await Promise.all(racers.map((n) => call('POST', `/api/games/${game.id}/join`, { token: users[n].token })));
    const codes = results.map((r) => r.status).sort();
    assert.deepEqual(codes, [200, 409, 409, 409, 409, 409]);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM game_players WHERE game_id = $1', [game.id]);
    assert.equal(rows[0].n, 1);
  });

  it('игра уже началась: записаться и выйти нельзя, в списке её нет', async () => {
    const { game } = await makeGame(users.org, [700]);
    await call('POST', `/api/games/${game.id}/join`, { token: users.p1.token });
    await pool.query(`UPDATE games SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '50 minutes' WHERE id = $1`, [game.id]);
    const j = await call('POST', `/api/games/${game.id}/join`, { token: users.p2.token });
    assert.equal(j.status, 409);
    assert.equal(j.body.error.code, 'game_started');
    const l = await call('DELETE', `/api/games/${game.id}/join`, { token: users.p1.token });
    assert.equal(l.status, 409);
    const list = await call('GET', '/api/games');
    assert.ok(!list.body.games.some((g) => g.id === game.id));
    const det = await call('GET', `/api/games/${game.id}`);
    assert.equal(det.body.game.status, 'started');
    await pool.query(`UPDATE games SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [game.id]);
    assert.equal((await call('GET', `/api/games/${game.id}`)).body.game.status, 'finished');
  });

  // ---------- отмена ----------

  it('организатор отменяет набор; бронь можно использовать для нового сбора', async () => {
    const { game, bookingIds } = await makeGame(users.org, [700]);
    await call('POST', `/api/games/${game.id}/join`, { token: users.p1.token });
    assert.equal((await call('POST', `/api/games/${game.id}/cancel`, { token: users.p1.token })).status, 404); // не организатор
    const c = await call('POST', `/api/games/${game.id}/cancel`, { token: users.org.token });
    assert.equal(c.status, 200);
    assert.equal(c.body.game.status, 'cancelled');
    assert.equal((await call('POST', `/api/games/${game.id}/cancel`, { token: users.org.token })).body.error.code, 'already_cancelled');
    const j = await call('POST', `/api/games/${game.id}/join`, { token: users.p2.token });
    assert.equal(j.status, 409);
    assert.equal(j.body.error.code, 'game_cancelled');
    const list = await call('GET', '/api/games');
    assert.ok(!list.body.games.some((g) => g.id === game.id));

    const again = await call('POST', '/api/games', { token: users.org.token, body: validBody(bookingIds) });
    assert.equal(again.status, 201);
    gameIds.push(again.body.game.id);
  });

  it('отмена брони закрывает сбор на неё', async () => {
    const { game, bookingIds } = await makeGame(users.org, [700, 700]);
    await call('POST', `/api/games/${game.id}/join`, { token: users.p1.token });
    const cb = await call('POST', `/api/bookings/${bookingIds[1]}/cancel`, { token: users.org.token });
    assert.equal(cb.status, 200);
    const det = await call('GET', `/api/games/${game.id}`, { token: users.p1.token });
    assert.equal(det.body.game.status, 'cancelled');
  });

  it('отмена брони без сбора работает как раньше', async () => {
    const ids = await makeBookings(users.p2, [700]);
    const r = await call('POST', `/api/bookings/${ids[0]}/cancel`, { token: users.p2.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.booking.status, 'cancelled');
  });

  // ---------- мои игры ----------

  it('«Мои брони» показывают, на какую бронь открыт набор', async () => {
    const { bookingIds } = await makeGame(users.p4, [700]);
    const free = await makeBookings(users.p4, [700]);
    const r = await call('GET', '/api/bookings/my', { token: users.p4.token });
    const byId = Object.fromEntries(r.body.bookings.map((b) => [b.id, b]));
    assert.ok(byId[bookingIds[0]].gameId > 0);
    assert.equal(byId[free[0]].gameId, null);
  });

  it('«мои игры»: организованные и те, куда записан', async () => {
    const { game: mine } = await makeGame(users.p5, [700]);
    const { game: other } = await makeGame(users.p6, [700]);
    await call('POST', `/api/games/${other.id}/join`, { token: users.p5.token });
    const r = await call('GET', '/api/games/mine', { token: users.p5.token });
    assert.equal(r.status, 200);
    const byId = Object.fromEntries(r.body.games.map((g) => [g.id, g]));
    assert.equal(byId[mine.id].isOrganizer, true);
    assert.equal(byId[other.id].isJoined, true);
    assert.equal(byId[other.id].contact.value, 'ivan_bishkek');
    assert.ok(r.body.games.every((g) => g.isOrganizer || g.isJoined));
  });

  it('демо-сборы из schema.sql на месте, если демо-данные загружены', async () => {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM games g JOIN users u ON u.id = g.organizer_id WHERE u.email LIKE 'demo.%@example.com'`);
    if (rows[0].n === 0) return; // демо удалены: пропускаем
    const list = await call('GET', '/api/games');
    assert.ok(list.body.games.length >= 8);
    assert.ok(list.body.games.every((g) => g.field.latitude !== null && g.pricePerPlayer > 0));
  });
});
