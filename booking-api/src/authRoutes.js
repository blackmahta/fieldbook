const express = require('express');
const jwt = require('jsonwebtoken');
const { ApiError } = require('./errors');
const { hashPassword, verifyPassword } = require('./passwords');
const { requireAuth } = require('./auth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const toUser = (u) => ({ id: u.id, fullName: u.full_name, email: u.email, role: u.role });

function authRouter(pool, jwtSecret) {
  const router = express.Router();

  const issueToken = (u) =>
    jwt.sign({ sub: String(u.id), role: u.role }, jwtSecret, { algorithm: 'HS256', expiresIn: '7d' });

  // Хэш для сравнения, когда email не найден: время ответа не выдаёт, есть ли такой аккаунт
  const dummyHashPromise = hashPassword('dummy-password-for-timing');

  // POST /api/auth/register  { fullName, email, password }
  // Роль всегда player: выбрать роль при регистрации нельзя.
  router.post('/register', async (req, res) => {
    const { fullName, email, password, phone } = req.body || {};

    if (typeof fullName !== 'string' || fullName.trim().length < 2 || fullName.trim().length > 100) {
      throw new ApiError(400, 'validation_error', 'Имя: от 2 до 100 символов');
    }
    if (typeof email !== 'string' || email.length > 254 || !EMAIL_RE.test(email.trim())) {
      throw new ApiError(400, 'validation_error', 'Некорректный email');
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
      throw new ApiError(400, 'validation_error', 'Пароль: от 8 до 200 символов');
    }

    if (phone !== undefined && phone !== null && phone !== '' &&
        (typeof phone !== 'string' || !/^[\d\s()+\-]{5,30}$/.test(phone.trim()))) {
      throw new ApiError(400, 'validation_error', 'Некорректный телефон');
    }

    let user;
    try {
      const { rows } = await pool.query(
        `INSERT INTO users (full_name, email, phone, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, full_name, email, role`,
        [fullName.trim(), email.trim().toLowerCase(), phone ? phone.trim() : null, await hashPassword(password)],
      );
      user = rows[0];
    } catch (err) {
      if (err.code === '23505') {
        throw new ApiError(409, 'email_taken', 'Пользователь с таким email уже есть');
      }
      throw err;
    }

    res.status(201).json({ token: issueToken(user), user: toUser(user) });
  });

  // POST /api/auth/login  { email, password }
  router.post('/login', async (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
      throw new ApiError(400, 'validation_error', 'Нужны email и пароль');
    }

    const { rows: [u] } = await pool.query(
      `SELECT id, full_name, email, role, password_hash
         FROM users WHERE lower(email) = lower($1)`,
      [email.trim()],
    );

    const ok = u
      ? await verifyPassword(password, u.password_hash)
      : (await verifyPassword(password, await dummyHashPromise), false);

    // Одинаковый ответ и для неверного пароля, и для несуществующего email
    if (!ok) throw new ApiError(401, 'invalid_credentials', 'Неверный email или пароль');

    res.json({ token: issueToken(u), user: toUser(u) });
  });

  // GET /api/auth/me — текущий пользователь по токену
  router.get('/me', requireAuth(jwtSecret), async (req, res) => {
    const { rows: [u] } = await pool.query(
      'SELECT id, full_name, email, role FROM users WHERE id = $1',
      [req.user.id],
    );
    if (!u) throw new ApiError(401, 'unauthorized', 'Пользователь не найден');
    res.json({ user: toUser(u) });
  });

  return router;
}

module.exports = { authRouter };
