// Теги распознанных условий AI-поиска. Каждый тег знает, какие поля фильтра он сбрасывает.
import { formatDay, formatPrice } from './format.js';

export const EXAMPLES = [
  'Крытый манеж 6×6 в Асанбае сегодня после 20:00 до 3000 сом',
  'Поле 5 на 5 в Джале завтра вечером',
  'Открытое поле на выходных до 1500 сом',
];

export function buildTags(f) {
  const tags = [];
  if (f.district) tags.push({ key: 'district', label: `Район: ${f.district}`, drop: ['district'] });
  if (f.isIndoor !== null) tags.push({ key: 'isIndoor', label: `Тип: ${f.isIndoor ? 'Крытый' : 'Открытый'}`, drop: ['isIndoor'] });
  if (f.format) tags.push({ key: 'format', label: `Формат: ${f.format.replace('x', '×')}`, drop: ['format'] });
  if (f.date) tags.push({ key: 'date', label: `Дата: ${formatDay(`${f.date}T12:00:00`)}`, drop: ['date'] });
  if (f.timeFrom && f.timeTo) tags.push({ key: 'time', label: `С ${f.timeFrom} до ${f.timeTo}`, drop: ['timeFrom', 'timeTo'] });
  else if (f.timeFrom) tags.push({ key: 'time', label: `После ${f.timeFrom}`, drop: ['timeFrom', 'timeTo'] });
  else if (f.timeTo) tags.push({ key: 'time', label: `До ${f.timeTo}`, drop: ['timeFrom', 'timeTo'] });
  if (f.maxPriceKgs) tags.push({ key: 'price', label: `До ${formatPrice(f.maxPriceKgs)}`, drop: ['maxPriceKgs'] });
  return tags;
}

// Фильтры без указанных полей
export function without(filters, keys) {
  const next = { ...filters };
  for (const k of keys) next[k] = null;
  return next;
}

export const bookingLink = (fieldId, slot) => `/fields/${fieldId}/book?date=${slot.date}&slot=${slot.id}`;
