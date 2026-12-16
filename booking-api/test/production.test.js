// Настройки для production: проверка окружения, SSL к базе, ограничение попыток входа, заголовки.
// БД не нужна: запросы, которые доходят до базы, здесь не отправляются.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../src/config');
const { sslConfig, withoutSslParams } = require('../src/db');
const { rateLimit } = require('../src/rateLimit');
const { createApp } = require('../src/app');

const good = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://u:p@host:5432/db',
  JWT_SECRET: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4',
  CORS_ORIGIN: 'https://fieldbook.vercel.app',
};

describe('loadConfig', () => {
  it('нормальный production', () => {
    const c = loadConfig(good);
    assert.equal(c.isProd, true);
    assert.deepEqual(c.corsOrigins, ['https://fieldbook.vercel.app']);
    assert.equal(c.trustProxy, 1);
    assert.equal(c.port, 3000);
    assert.equal(c.authRateLimit.max, 20);
    assert.equal(c.authRateLimit.windowMs, 15 * 60_000);
  });

  it('убирает «/» в конце адресов и понимает список', () => {
    const c = loadConfig({ ...good, CORS_ORIGIN: 'https://a.example.com/, https://b.example.com' });
    assert.deepEqual(c.corsOrigins, ['https://a.example.com', 'https://b.example.com']);
  });

  it('в production отклоняет слабый секрет и заготовку из .env.example', () => {
    assert.throws(() => loadConfig({ ...good, JWT_SECRET: 'short-secret-123456' }), /JWT_SECRET/);
    assert.throws(() => loadConfig({ ...good, JWT_SECRET: 'замените-на-длинную-случайную-строку-0123456789' }), /JWT_SECRET/);
    assert.throws(() => loadConfig({ ...good, JWT_SECRET: undefined }), /JWT_SECRET/);
  });

  it('в production нужен CORS_ORIGIN с https; «*» и пути запрещены', () => {
    assert.throws(() => loadConfig({ ...good, CORS_ORIGIN: '' }), /CORS_ORIGIN/);
    assert.throws(() => loadConfig({ ...good, CORS_ORIGIN: '*' }), /CORS_ORIGIN/);
    assert.throws(() => loadConfig({ ...good, CORS_ORIGIN: 'http://fieldbook.example.com' }), /https/);
    assert.throws(() => loadConfig({ ...good, CORS_ORIGIN: 'https://x.example.com/app' }), /без пути/);
    assert.throws(() => loadConfig({ ...good, CORS_ORIGIN: 'не адрес' }), /CORS_ORIGIN/);
    assert.doesNotThrow(() => loadConfig({ ...good, CORS_ORIGIN: 'http://localhost:5173' })); // локальная проверка prod-сборки
  });

  it('вне production мягче: короткий секрет от 16 символов, CORS не обязателен', () => {
    const c = loadConfig({ DATABASE_URL: 'x', JWT_SECRET: '1234567890123456' });
    assert.equal(c.isProd, false);
    assert.deepEqual(c.corsOrigins, []);
    assert.equal(c.trustProxy, false);
    assert.throws(() => loadConfig({ DATABASE_URL: 'x', JWT_SECRET: '123' }), /JWT_SECRET/);
  });

  it('DATABASE_URL, PORT и лимиты проверяются', () => {
    assert.throws(() => loadConfig({ ...good, DATABASE_URL: '' }), /DATABASE_URL/);
    assert.equal(loadConfig({ ...good, PORT: '10000' }).port, 10000);
    assert.throws(() => loadConfig({ ...good, PORT: 'abc' }), /PORT/);
    assert.equal(loadConfig({ ...good, AUTH_RATE_LIMIT_MAX: '0' }).authRateLimit.max, 0);
    assert.throws(() => loadConfig({ ...good, AUTH_RATE_LIMIT_MAX: '-1' }), /AUTH_RATE_LIMIT_MAX/);
  });
});

describe('SSL к базе', () => {
  it('sslConfig по режимам', () => {
    assert.equal(sslConfig({}), undefined);
    assert.equal(sslConfig({ DATABASE_SSL: 'off' }), false);
    assert.deepEqual(sslConfig({ DATABASE_SSL: 'no-verify' }), { rejectUnauthorized: false });
    assert.deepEqual(sslConfig({ DATABASE_SSL: 'on' }), { rejectUnauthorized: true });
    assert.equal(sslConfig({ DATABASE_SSL: 'on', DATABASE_CA: 'A\\nB' }).ca, 'A\nB');
    assert.throws(() => sslConfig({ DATABASE_SSL: 'maybe' }), /DATABASE_SSL/);
  });

  it('withoutSslParams убирает параметры SSL, остальное не трогает', () => {
    const out = withoutSslParams('postgresql://postgres.ref:pw%40x@aws-0.pooler.supabase.com:5432/postgres?sslmode=require&application_name=fb');
    assert.ok(!out.includes('sslmode'));
    assert.ok(out.includes('application_name=fb'));
    assert.ok(out.includes('postgres.ref:pw%40x@'));
    assert.equal(withoutSslParams('не url'), 'не url');
  });
});

describe('rateLimit', () => {
  const call = (limiter, ip = '1.1.1.1') => {
    const headers = {};
    let err;
    limiter({ ip }, { set: (k, v) => { headers[k] = v; } }, (e) => { err = e; });
    return { err, headers };
  };

  it('пропускает max запросов, потом 429 с Retry-After, через окно снова можно', () => {
    let t = 1_000_000;
    const limiter = rateLimit({ max: 3, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 3; i += 1) assert.equal(call(limiter).err, undefined);
    const blocked = call(limiter);
    assert.equal(blocked.err.status, 429);
    assert.equal(blocked.err.code, 'rate_limited');
    assert.equal(blocked.headers['Retry-After'], '60');
    assert.equal(call(limiter, '2.2.2.2').err, undefined); // другой IP не затронут
    t += 60_001;
    assert.equal(call(limiter).err, undefined);
  });

  it('max = 0 отключает ограничение', () => {
    const limiter = rateLimit({ max: 0, windowMs: 1000 });
    for (let i = 0; i < 50; i += 1) assert.equal(call(limiter).err, undefined);
  });
});

describe('HTTP: заголовки, CORS, лимит входа', () => {
  const start = (opts) => new Promise((resolve) => {
    const server = createApp({ pool: null, jwtSecret: 'x'.repeat(40), ...opts }).listen(0, () => resolve(server));
  });

  it('заголовки безопасности и no-store на API', async () => {
    const server = await start({});
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const h = await fetch(`${base}/health`);
      assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(h.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(h.headers.get('x-powered-by'), null);
      const api = await fetch(`${base}/api/nothing`);
      assert.equal(api.status, 404);
      assert.equal(api.headers.get('cache-control'), 'no-store');
    } finally { server.close(); }
  });

  it('CORS: разрешён только свой фронтенд (и «/» в конце в настройке не мешает)', async () => {
    const server = await start({ corsOrigin: 'https://fieldbook.vercel.app/' });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const ok = await fetch(`${base}/health`, { headers: { Origin: 'https://fieldbook.vercel.app' } });
      assert.equal(ok.headers.get('access-control-allow-origin'), 'https://fieldbook.vercel.app');
      const bad = await fetch(`${base}/health`, { headers: { Origin: 'https://evil.example.com' } });
      assert.equal(bad.headers.get('access-control-allow-origin'), null);
    } finally { server.close(); }
  });

  it('вход и регистрация: после лимита 429, остальные маршруты не затронуты', async () => {
    const server = await start({ authRateLimit: { max: 3, windowMs: 60_000 } });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const login = () => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const statuses = [];
      for (let i = 0; i < 5; i += 1) statuses.push((await login()).status);
      assert.deepEqual(statuses, [400, 400, 400, 429, 429]);
      const r = await login();
      assert.equal((await r.json()).error.code, 'rate_limited');
      assert.ok(r.headers.get('retry-after'));
      assert.equal((await fetch(`${base}/health`)).status, 200);
    } finally { server.close(); }
  });
});
