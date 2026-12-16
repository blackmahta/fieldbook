// Общие функции форматирования. Валюта вынесена в одну константу.
export const CURRENCY = 'сом';

export const formatPrice = (value) =>
  `${Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${CURRENCY}`;

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// «Пн, 14 декабря»
export const formatDay = (isoOrDate) =>
  capitalize(
    new Date(isoOrDate).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' }),
  );

// Короткий вид для вкладок дат: { dow: 'ПН', day: 14 }
export const shortDay = (date) => ({
  dow: date.toLocaleDateString('ru-RU', { weekday: 'short' }).replace('.', '').toUpperCase(),
  day: date.getDate(),
});

// YYYY-MM-DD по местному времени браузера
export const toDateKey = (date) => date.toLocaleDateString('sv-SE');

// «17:00 – 18:00» по времени из API
export const formatRange = (slot) => `${slot.time} – ${slot.timeEnd}`;

// Номер брони для показа: #FB-0042
export const bookingNumber = (id) => `#FB-${String(id).padStart(4, '0')}`;
