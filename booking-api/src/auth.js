const jwt = require('jsonwebtoken');
const { ApiError } = require('./errors');

const ROLES = new Set(['player', 'owner', 'admin']);

// Проверяет заголовок "Authorization: Bearer <JWT>".
// Токен подписывается алгоритмом HS256 общим секретом JWT_SECRET.
// В payload нужны: sub (id пользователя) и role (player | owner | admin).
// Выдача токенов (регистрация/вход) делается в отдельной задаче:
// достаточно подписать токен тем же секретом и таким же payload.
function requireAuth(jwtSecret) {
  return (req, _res, next) => {
    const [scheme, token] = (req.get('authorization') || '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      return next(new ApiError(401, 'unauthorized', 'Нужен заголовок Authorization: Bearer <token>'));
    }
    try {
      // algorithms зафиксирован явно: защита от подмены алгоритма в токене
      const payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
      const id = Number(payload.sub);
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('bad sub');
      req.user = { id, role: ROLES.has(payload.role) ? payload.role : 'player' };
      return next();
    } catch {
      return next(new ApiError(401, 'unauthorized', 'Токен недействителен или просрочен'));
    }
  };
}

module.exports = { requireAuth };
