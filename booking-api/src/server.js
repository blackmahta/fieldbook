require('dotenv').config();
const { loadConfig } = require('./config');
const { createPool } = require('./db');
const { createApp } = require('./app');
const { createLlm } = require('./llmParser');

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(`Ошибка настройки: ${err.message}`);
  process.exit(1);
}

const ai = createLlm({
  provider: config.aiProvider,
  anthropicKey: config.anthropicApiKey,
  geminiKey: config.geminiApiKey,
  model: config.aiModel,
});
const pool = createPool();
const app = createApp({
  pool,
  jwtSecret: config.jwtSecret,
  corsOrigin: config.corsOrigins,
  trustProxy: config.trustProxy,
  authRateLimit: config.authRateLimit,
  aiSearch: {
    llm: ai ? ai.llm : null,
    chat: ai ? ai.chat : null,
    rateLimit: config.aiRateLimit,
  },
});

const server = app.listen(config.port, () => {
  console.log(`API запущен на порту ${config.port} (${config.isProd ? 'production' : 'development'})`);
  console.log(ai ? `AI-поиск: ${ai.name} (${ai.model}) + локальный разбор как запасной` : 'AI-поиск: ключ GEMINI_API_KEY или ANTHROPIC_API_KEY не задан, работает локальный разбор запроса');
  if (!config.corsOrigins.length) console.warn('CORS_ORIGIN не задан: браузер не сможет обращаться к API с другого адреса');
});

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
