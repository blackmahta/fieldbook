// Тесты регистрации и входа. Нужна БД с db/schema.sql.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');

describe('API регистрации и входа', () => {
  let pool, server, base;
  const stamp = Date.now();
  const email = `Test.User.${stamp}@Example.com`;
  const password = 'correct-horse-battery';

  const post = async (path, body, token) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  before(async () => {
    pool = createPool();
    server = createApp({ pool, jwtSecret: 'test-secret-for-integration-tests' }).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await pool.query(`DELETE FROM users WHERE lower(email) LIKE 'test.user.%@example.com'`);
    await new Promise((r) => server.close(r));
    await pool.end();
  });

  it('регистрация: 201, токен, пароль в ответ и в БД открытым текстом не попадает', async () => {
    const r = await post('/api/auth/register', { fullName: 'Тест Юзер', email, password });
    assert.equal(r.status, 201);
    assert.ok(r.body.token);
    assert.equal(r.body.user.role, 'player');
    assert.equal(r.body.user.email, email.toLowerCase());
    assert.ok(!JSON.stringify(r.body).includes(password));
    assert.ok(!('password_hash' in r.body.user));

    const { rows: [u] } = await pool.query('SELECT password_hash FROM users WHERE lower(email)=lower($1)', [email]);
    assert.ok(u.password_hash.startsWith('scrypt$'));
    assert.ok(!u.password_hash.includes(password));
  });

  it('телефон необязателен, но сохраняется и проверяется', async () => {
    const ok = await post('/api/auth/register', {
      fullName: 'С телефоном', email: `test.user.${stamp}.3@example.com`, password, phone: '+996 555 123-456',
    });
    assert.equal(ok.status, 201);
    const { rows: [u] } = await pool.query('SELECT phone FROM users WHERE id = $1', [ok.body.user.id]);
    assert.equal(u.phone, '+996 555 123-456');

    const bad = await post('/api/auth/register', {
      fullName: 'Плохой', email: `test.user.${stamp}.4@example.com`, password, phone: 'abc',
    });
    assert.equal(bad.status, 400);
  });

  it('роль из запроса игнорируется: админом не стать', async () => {
    const r = await post('/api/auth/register', {
      fullName: 'Хакер', email: `test.user.${stamp}.2@example.com`, password, role: 'admin',
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.user.role, 'player');
  });

  it('повторный email (в другом регистре): 409', async () => {
    const r = await post('/api/auth/register', { fullName: 'Ещё раз', email: email.toUpperCase(), password });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'email_taken');
  });

  it('валидация: 400', async () => {
    const bad = [
      { fullName: 'А', email, password },
      { fullName: 'Имя', email: 'не-почта', password },
      { fullName: 'Имя', email: 'a@b.co', password: 'short' },
      { fullName: 'Имя', email: 'a@b.co' },
      { fullName: 'Имя', email: ['a@b.co'], password },
      {},
    ];
    for (const body of bad) {
      const r = await post('/api/auth/register', body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
  });

  it('вход: 200 и рабочий токен (email без учёта регистра)', async () => {
    const r = await post('/api/auth/login', { email: email.toLowerCase(), password });
    assert.equal(r.status, 200);
    const me = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${r.body.token}` } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.email, email.toLowerCase());

    const mine = await fetch(`${base}/api/bookings/my`, { headers: { authorization: `Bearer ${r.body.token}` } });
    assert.equal(mine.status, 200);
  });

  it('неверный пароль и несуществующий email: одинаковый 401', async () => {
    const wrongPass = await post('/api/auth/login', { email, password: 'wrong-password' });
    const noUser = await post('/api/auth/login', { email: 'nobody@example.com', password });
    assert.equal(wrongPass.status, 401);
    assert.equal(noUser.status, 401);
    assert.deepEqual(wrongPass.body, noUser.body);
  });

  it('демо-пользователь с заглушкой вместо хэша: 401, а не 500', async () => {
    const r = await post('/api/auth/login', { email: 'player@example.com', password: 'demo-hash' });
    assert.equal(r.status, 401);
  });

  it('вход без полей: 400; /me без токена: 401', async () => {
    assert.equal((await post('/api/auth/login', {})).status, 400);
    assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
  });
});
