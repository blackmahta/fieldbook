// Всё про сборы на игру: подписи, статусы, расчёт доли, группировка броней.
import { formatDay } from './format.js';

export const FORMATS = [5, 6, 7, 8]; // 5×5 ... 8×8
export const LEVELS = [
  ['beginner', 'Новички'],
  ['amateur', 'Любители'],
  ['advanced', 'Уверенный'],
];
export const CONTACTS = [
  { id: 'telegram', label: 'Telegram', placeholder: '@username' },
  { id: 'whatsapp', label: 'WhatsApp', placeholder: '+996 555 123 456' },
  { id: 'phone', label: 'Телефон', placeholder: '+996 555 123 456' },
];

export const STATUS = {
  open: { label: 'Идёт набор', cls: 'status--ok' },
  full: { label: 'Команда собрана', cls: 'status--full' },
  started: { label: 'Игра идёт', cls: 'status--done' },
  finished: { label: 'Игра прошла', cls: 'status--done' },
  cancelled: { label: 'Игра отменена', cls: 'status--cancelled' },
};

const timeOf = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

// «Пт, 18 декабря · 19:00 – 21:00»
export const gameWhen = (g) => `${formatDay(g.startsAt)} · ${timeOf(g.startsAt)} – ${timeOf(g.endsAt)}`;

export function placesWord(n) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'место';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'места';
  return 'мест';
}

// Идёт набор: «Нужно ещё 4 из 10» или «Команда собрана». Когда набор закончен (игра идёт, прошла или отменена),
// «нужно ещё» не показываем: пишем состав или что набор закрыт.
export function spotsText(g) {
  if (g.status === 'cancelled') return 'Набор закрыт';
  if (g.status === 'finished' || g.status === 'started') return `Состав: ${g.playersCount} из ${g.playersTotal}`;
  return g.spotsLeft > 0 ? `Нужно ещё ${g.spotsLeft} из ${g.playersTotal}` : 'Команда собрана';
}

// Набор уже закончен: игра идёт, прошла или отменена
export const isRecruitingOver = (g) => g.status === 'finished' || g.status === 'started' || g.status === 'cancelled';

// Ориентировочная доля с человека: общая стоимость / число игроков, округляем вверх до целого сома.
// Та же формула, что на сервере (pricePerPlayer), нужна форме для расчёта «вживую».
export const sharePerPlayer = (total, players) => (players > 0 ? Math.ceil(total / players) : 0);

// Брони, на которые можно открыть набор, склеенные в «серии»: подряд идущие часы одного поля.
// Брони без набора, подтверждённые и ещё не начавшиеся. now передаётся снаружи (миллисекунды).
export function groupRuns(bookings, now) {
  const free = bookings
    .filter((b) => b.status === 'confirmed' && !b.gameId && new Date(b.startTime).getTime() > now)
    .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
  const runs = [];
  for (const b of free) {
    const last = runs[runs.length - 1];
    if (last && last.fieldId === b.field.id && new Date(last.endTime).getTime() === new Date(b.startTime).getTime() && last.ids.length < 8) {
      last.ids.push(b.id);
      last.endTime = b.endTime;
      last.total += b.totalPrice;
    } else {
      runs.push({ fieldId: b.field.id, field: b.field, ids: [b.id], startTime: b.startTime, endTime: b.endTime, total: b.totalPrice });
    }
  }
  return runs;
}
