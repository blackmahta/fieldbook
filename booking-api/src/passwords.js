// Хэширование паролей встроенным crypto.scrypt: отдельных пакетов ставить не нужно.
// Формат хранения: scrypt$<salt base64>$<hash base64>
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const KEY_LEN = 64;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

// Возвращает true/false. Битый или чужой формат хэша (например, заглушка
// 'demo-hash' из демо-данных) даёт false, а не ошибку.
async function verifyPassword(password, stored) {
  const [scheme, saltB64, hashB64] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  if (expected.length !== KEY_LEN) return false;
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), KEY_LEN);
  return crypto.timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword };
