// Только для разработки: выпускает JWT, чтобы пробовать API через Postman/curl
// до того, как будет готова регистрация и вход.
//   npm run token -- 3 player     (id пользователя, роль: player | owner | admin)
require('dotenv').config();
const jwt = require('jsonwebtoken');

const [id, role = 'player'] = process.argv.slice(2);

if (!process.env.JWT_SECRET) {
  console.error('Не задан JWT_SECRET (см. .env.example)');
  process.exit(1);
}
if (!/^\d+$/.test(id || '') || !['player', 'owner', 'admin'].includes(role)) {
  console.error('Использование: npm run token -- <id пользователя> [player|owner|admin]');
  process.exit(1);
}

console.log(jwt.sign({ sub: id, role }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '7d' }));
