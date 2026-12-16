const { ApiError } = require('./errors');

// Простой ограничитель «не более max запросов с одного IP за окно windowMs».
// Хранит счётчики в памяти процесса: подходит для одного экземпляра сервиса (наш случай).
// Если запустите несколько экземпляров, счётчики будут у каждого свои.
function rateLimit({ max, windowMs, now = Date.now }) {
  if (!max) return (_req, _res, next) => next(); // 0 = выключено
  const hits = new Map(); // ip -> { count, resetAt }

  const timer = setInterval(() => {
    const t = now();
    for (const [ip, h] of hits) if (h.resetAt <= t) hits.delete(ip);
  }, Math.min(windowMs, 60_000));
  timer.unref(); // не мешает процессу завершиться

  return (req, res, next) => {
    const t = now();
    const key = req.ip || 'unknown';
    let h = hits.get(key);
    if (!h || h.resetAt <= t) {
      h = { count: 0, resetAt: t + windowMs };
      hits.set(key, h);
    }
    h.count += 1;
    if (h.count > max) {
      res.set('Retry-After', String(Math.ceil((h.resetAt - t) / 1000)));
      return next(new ApiError(429, 'rate_limited', 'Слишком много попыток. Попробуйте позже'));
    }
    return next();
  };
}

module.exports = { rateLimit };
