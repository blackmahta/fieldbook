// Чтение и проверка переменных окружения. Все секреты и адреса приходят отсюда, в коде их нет.
// В production (NODE_ENV=production) проверки строже: слабый JWT_SECRET или пустой CORS_ORIGIN
// остановят запуск сразу, а не дадут сервису тихо работать небезопасно.

const PLACEHOLDER = /замените|change-?me|example|your[-_ ]?secret|секрет/i;

function intOr(value, fallback, name, { min = 0 } = {}) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name}: целое число не меньше ${min}`);
  return n;
}

// Origin в браузере выглядит как https://host (без пути и без «/» в конце).
// Лишний «/» в настройках, частая ошибка, из-за него CORS молча не срабатывает, поэтому убираем его.
function parseOrigins(raw, isProd) {
  const list = String(raw || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (list.length === 0) {
    if (isProd) throw new Error('CORS_ORIGIN: укажите адрес фронтенда, например https://fieldbook.vercel.app');
    return [];
  }
  for (const o of list) {
    if (o === '*') throw new Error('CORS_ORIGIN: «*» не поддерживается, укажите конкретные адреса');
    let u;
    try { u = new URL(o); } catch { throw new Error(`CORS_ORIGIN: «${o}» не похоже на адрес (нужен вид https://host)`); }
    if (!['http:', 'https:'].includes(u.protocol) || u.pathname !== '/' || u.search || u.hash) {
      throw new Error(`CORS_ORIGIN: «${o}» должен быть только адресом сайта, без пути`);
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (isProd && u.protocol !== 'https:' && !local) {
      throw new Error(`CORS_ORIGIN: «${o}» в production должен быть https`);
    }
  }
  return list;
}

function parseTrustProxy(raw, isProd) {
  if (raw === undefined || raw === '') return isProd ? 1 : false; // за прокси платформы (Render) берём первый хоп
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return intOr(raw, false, 'TRUST_PROXY');
}

function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';

  const jwtSecret = env.JWT_SECRET || '';
  const minSecret = isProd ? 32 : 16;
  if (jwtSecret.length < minSecret) {
    throw new Error(`JWT_SECRET: не менее ${minSecret} символов. Сгенерировать: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`);
  }
  if (isProd && PLACEHOLDER.test(jwtSecret)) {
    throw new Error('JWT_SECRET похож на значение из .env.example. Сгенерируйте настоящий секрет');
  }
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL не задан');

  return {
    isProd,
    jwtSecret,
    port: intOr(env.PORT, 3000, 'PORT', { min: 1 }),
    corsOrigins: parseOrigins(env.CORS_ORIGIN, isProd),
    trustProxy: parseTrustProxy(env.TRUST_PROXY, isProd),
    // Умный поиск: ключ LLM только на сервере. Без ключа работает локальный разбор запроса.
    aiProvider: (env.AI_PROVIDER || '').trim().toLowerCase(), // gemini | anthropic | пусто = по наличию ключа
    anthropicApiKey: env.ANTHROPIC_API_KEY || '',
    geminiApiKey: env.GEMINI_API_KEY || '',
    aiModel: env.AI_MODEL || '', // пусто = модель по умолчанию у выбранного провайдера
    aiRateLimit: {
      max: intOr(env.AI_RATE_LIMIT_MAX, 30, 'AI_RATE_LIMIT_MAX'),
      windowMs: intOr(env.AI_RATE_LIMIT_WINDOW_MIN, 10, 'AI_RATE_LIMIT_WINDOW_MIN', { min: 1 }) * 60_000,
    },
    // Ограничение попыток входа и регистрации: max запросов с одного IP за окно. 0 = выключено.
    authRateLimit: {
      max: intOr(env.AUTH_RATE_LIMIT_MAX, 20, 'AUTH_RATE_LIMIT_MAX'),
      windowMs: intOr(env.AUTH_RATE_LIMIT_WINDOW_MIN, 15, 'AUTH_RATE_LIMIT_WINDOW_MIN', { min: 1 }) * 60_000,
    },
  };
}

module.exports = { loadConfig, parseOrigins };
