const express = require('express');
const cors = require('cors');
const { requireAuth } = require('./auth');
const { bookingsRouter } = require('./bookings');
const { fieldsRouter } = require('./fields');
const { gamesRouter } = require('./games');
const { aiSearchRouter } = require('./aiSearch');
const { aiChatRouter } = require('./aiChat');
const { authRouter } = require('./authRoutes');
const { ApiError } = require('./errors');
const { rateLimit } = require('./rateLimit');

const send = (res, status, code, message) =>
  res.status(status).json({ error: { code, message } });

// eslint-disable-next-line no-unused-vars
function errorHandler(err, _req, res, _next) {
  if (err instanceof ApiError) return send(res, err.status, err.code, err.message);

  // Невалидный JSON в теле запроса
  if (err.type === 'entity.parse.failed') {
    return send(res, 400, 'invalid_json', 'Тело запроса не является корректным JSON');
  }
  // Гонка: два запроса одновременно прошли проверку, второго остановил уникальный индекс
  if (err.code === '23505' && err.constraint === 'bookings_one_active_per_slot_uq') {
    return send(res, 409, 'slot_taken', 'Этот слот уже забронирован');
  }
  // Пользователь из токена не существует в БД
  if (err.code === '23503') {
    return send(res, 401, 'unauthorized', 'Пользователь не найден');
  }

  console.error(err);
  return send(res, 500, 'internal_error', 'Внутренняя ошибка сервера');
}

// corsOrigin: строка «a,b» или массив адресов фронтенда.
// trustProxy: сколько прокси стоит перед сервисом (на Render 1), нужно для настоящего IP клиента.
// authRateLimit: { max, windowMs } для входа и регистрации; не задан = без ограничения (так в тестах).
// aiSearch: { llm, rateLimit }; llm это функция разбора запроса (см. llmParser), без неё работает локальный парсер.
function createApp({ pool, jwtSecret, corsOrigin, trustProxy, authRateLimit, aiSearch }) {
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store'); // ответы API с личными данными не кэшируем
    next();
  });

  if (corsOrigin && corsOrigin.length) {
    const origins = Array.isArray(corsOrigin) ? corsOrigin : corsOrigin.split(',').map((s) => s.trim().replace(/\/+$/, ''));
    app.use(cors({ origin: origins }));
  }
  app.use(express.json({ limit: '10kb' }));

  app.get('/health', (_req, res) => res.json({ ok: true }));
  if (authRateLimit) {
    const limiter = rateLimit(authRateLimit);
    app.post('/api/auth/login', limiter);
    app.post('/api/auth/register', limiter);
  }
  app.use('/api/auth', authRouter(pool, jwtSecret));
  // Каталог полей и свободные слоты открыты без входа
  app.use('/api/fields', fieldsRouter(pool, jwtSecret));
  // Сборы на игру: список и детали открыты, запись и создание требуют входа (внутри роутера)
  // Умный поиск полей по тексту: открыт всем, текстовые запросы ограничены по IP
  app.use('/api/ai-search', aiSearchRouter(pool, aiSearch || {}));
  // Чат-ассистент: aiSearch.chat это LLM для диалога; без него работает локальная логика
  app.use('/api/ai-chat', aiChatRouter(pool, { llm: (aiSearch || {}).chat, rateLimit: (aiSearch || {}).rateLimit, now: (aiSearch || {}).now }));
  app.use('/api/games', gamesRouter(pool, jwtSecret));
  app.use('/api/bookings', requireAuth(jwtSecret), bookingsRouter(pool));

  app.use((_req, res) => send(res, 404, 'not_found', 'Маршрут не найден'));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
