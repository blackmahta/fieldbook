// Выбор времени и расчёт стоимости. Вся арифметика в копейках (целые числа),
// чтобы не накапливались ошибки дробных чисел: 100.1 + 200.2 должно быть 300.3.
import { formatPrice } from './format.js';

export const MAX_SLOTS = 8; // столько же разрешает сервер

const cents = (value) => Math.round(Number(value) * 100);
const ms = (iso) => new Date(iso).getTime();

// Длительность слота в часах (1, 0.5, 1.5 ...)
export const slotHours = (slot) => (ms(slot.endTime) - ms(slot.startTime)) / 3_600_000;

// «1 ч», «1.5 ч», «2 ч»
export function formatHours(hours) {
  const h = Math.round(hours * 100) / 100;
  return `${Number.isInteger(h) ? h : String(h)} ч`;
}

const follows = (a, b) => ms(a.endTime) === ms(b.startTime); // b начинается там, где заканчивается a

// Новый выбор после нажатия на слот. selection всегда непрерывный диапазон по времени:
//  - пусто -> выбираем слот;
//  - слот уже выбран: крайний снимается, средний начинает выбор заново с него;
//  - слот соседний с диапазоном -> диапазон расширяется (не больше MAX_SLOTS);
//  - любой другой слот -> новый выбор с него.
// Если достигнут максимум, возвращается тот же массив (selection === результат).
export function toggleSlot(selection, slot) {
  if (selection.length === 0) return [slot];

  const idx = selection.findIndex((s) => s.id === slot.id);
  if (idx !== -1) {
    if (selection.length === 1) return [];
    if (idx === 0) return selection.slice(1);
    if (idx === selection.length - 1) return selection.slice(0, -1);
    return [slot];
  }

  const first = selection[0];
  const last = selection[selection.length - 1];
  if (follows(last, slot)) return selection.length >= MAX_SLOTS ? selection : [...selection, slot];
  if (follows(slot, first)) return selection.length >= MAX_SLOTS ? selection : [slot, ...selection];
  return [slot];
}

// Расчёт по выбранным слотам. Цена берётся из каждого слота: у слотов могут быть разные
// тарифы (дневной, вечерний с освещением). Если тариф один, получится обычная ставка за час.
// Возвращает null, если ничего не выбрано.
export function buildQuote(selection) {
  if (!selection.length) return null;
  const slots = [...selection].sort((a, b) => ms(a.startTime) - ms(b.startTime));

  const lines = [];
  for (const slot of slots) {
    const hours = slotHours(slot);
    const sum = cents(slot.price);
    const rate = hours > 0 ? sum / hours : 0; // копеек в час
    const prev = lines[lines.length - 1];
    if (prev && Math.round(prev.rate) === Math.round(rate)) {
      prev.hours += hours;
      prev.sum += sum;
      prev.to = slot.timeEnd;
    } else {
      lines.push({ from: slot.time, to: slot.timeEnd, hours, rate, sum });
    }
  }

  const hours = lines.reduce((acc, l) => acc + l.hours, 0);
  const total = lines.reduce((acc, l) => acc + l.sum, 0) / 100;
  return {
    slots,
    from: slots[0].time,
    to: slots[slots.length - 1].timeEnd,
    hours,
    total,
    lines: lines.map((l) => ({ ...l, rate: l.rate / 100, sum: l.sum / 100 })),
    single: lines.length === 1, // один тариф на весь диапазон
  };
}

// «2 ч × 1 500 сом = 3 000 сом»
export const formatLine = (l) => `${formatHours(l.hours)} × ${formatPrice(l.rate)} = ${formatPrice(l.sum)}`;
