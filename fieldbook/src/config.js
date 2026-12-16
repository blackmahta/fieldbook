// Все настройки из переменных окружения. Vite подставляет VITE_* при сборке (не при запуске!),
// поэтому после изменения значения на хостинге проект нужно пересобрать (Redeploy).

const env = import.meta.env;

// Адрес API с /api на конце. Для разработки есть запасной localhost; в production сборка
// без VITE_API_URL останавливается (см. vite.config.js), так что запасной адрес туда не попадёт.
export const API_URL = (env.VITE_API_URL || 'http://localhost:8000/api').replace(/\/+$/, '');

// Подложка карты. По умолчанию публичные тайлы OpenStreetMap: подходят для демо и небольшого трафика
// (правила: https://operations.osmfoundation.org/policies/tiles/). Для большой нагрузки возьмите провайдера
// с ключом (MapTiler, Stadia, Thunderforest) и задайте его адрес и подпись.
export const MAP_TILE_URL = env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const MAP_ATTRIBUTION =
  env.VITE_MAP_ATTRIBUTION ||
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

// Почта в подвале сайта
export const CONTACT_EMAIL = env.VITE_CONTACT_EMAIL || 'hello@fieldbook.ru';
