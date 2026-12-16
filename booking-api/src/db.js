const { Pool, types } = require('pg');

// BIGINT (int8) драйвер отдаёт строкой. Наши ID намного меньше 2^53,
// поэтому отдаём числами, чтобы фронтенду не приходилось их приводить.
types.setTypeParser(20, (value) => parseInt(value, 10));

// SSL к базе. Управляется переменной DATABASE_SSL:
//   не задана: как в строке подключения (например, ?sslmode=require внутри DATABASE_URL);
//   off: без SSL (локальная база, внутренний адрес Render);
//   on: SSL с проверкой сертификата (при необходимости положите CA в DATABASE_CA);
//   no-verify: шифрование без проверки сертификата (нужно для Supabase pooler, если нет CA).
function sslConfig(env = process.env) {
  const mode = (env.DATABASE_SSL || '').toLowerCase();
  if (mode === '') return undefined;
  if (mode === 'off') return false;
  if (mode === 'no-verify') return { rejectUnauthorized: false };
  if (mode === 'on') {
    const ca = env.DATABASE_CA ? env.DATABASE_CA.replace(/\\n/g, '\n') : undefined;
    return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
  }
  throw new Error('DATABASE_SSL: off, on или no-verify');
}

// Если в строке подключения есть sslmode/sslrootcert и т. п., драйвер pg заменяет ими объект ssl
// и наши настройки пропадают. Поэтому при заданном DATABASE_SSL эти параметры убираем из адреса.
function withoutSslParams(connectionString) {
  try {
    const u = new URL(connectionString);
    for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'ssl']) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return connectionString;
  }
}

function createPool(connectionString = process.env.DATABASE_URL, env = process.env) {
  if (!connectionString) {
    throw new Error('Не задана переменная окружения DATABASE_URL');
  }
  const ssl = sslConfig(env);
  const pool = new Pool({
    connectionString: ssl === undefined ? connectionString : withoutSslParams(connectionString),
    ...(ssl === undefined ? {} : { ssl }),
    max: Number(env.DATABASE_POOL_MAX) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000, // не висеть вечно, если база недоступна или просыпается
  });
  // Облачные базы и пулеры закрывают простаивающие соединения. Без обработчика такая ошибка
  // в «спящем» соединении роняла бы весь процесс.
  pool.on('error', (err) => console.error('Ошибка соединения с БД (в пуле):', err.message));
  return pool;
}

// Выполняет fn внутри транзакции: COMMIT при успехе, ROLLBACK при любой ошибке.
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { createPool, withTransaction, sslConfig, withoutSslParams };
