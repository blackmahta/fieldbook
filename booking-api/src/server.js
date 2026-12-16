require('dotenv').config();
const { loadConfig } = require('./config');
const { createPool } = require('./db');
const { createApp } = require('./app');

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(`Ошибка настройки: ${err.message}`);
  process.exit(1);
}

const pool = createPool();
const app = createApp({
  pool,
  jwtSecret: config.jwtSecret,
  corsOrigin: config.corsOrigins,
  trustProxy: config.trustProxy,
  authRateLimit: config.authRateLimit,
});

const server = app.listen(config.port, () => {
  console.log(`API запущен на порту ${config.port} (${config.isProd ? 'production' : 'development'})`);
  if (!config.corsOrigins.length) console.warn('CORS_ORIGIN не задан: браузер не сможет обращаться к API с другого адреса');
});

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
