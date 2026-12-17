// Все запросы к бэкенду (папка booking-api, порт 8000).
import { API_URL } from '../config.js';

const TOKEN_KEY = 'fieldbook_token';

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const setToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* хранилище недоступно */ }
};

// Ошибка с кодом и текстом от сервера: { status, code, message }
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function call(path, { method = 'GET', body, auth = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Нет связи с сервером. Проверьте, что бэкенд запущен');
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && auth === true) setToken(null); // токен просрочен или недействителен
    throw new ApiError(res.status, data?.error?.code || 'error', data?.error?.message || `Ошибка сервера: ${res.status}`);
  }
  return data;
}

// ---------- Поля и слоты (без входа) ----------

// filters: { sport: 'football', district, q }
export async function getFields(filters = {}) {
  const params = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''),
  );
  const query = params.toString();
  return (await call(`/fields${query ? `?${query}` : ''}`)).fields;
}

// Детали поля или null, если такого нет.
export async function getField(id) {
  try {
    return (await call(`/fields/${encodeURIComponent(id)}`)).field;
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

// Свободные слоты поля на дату (YYYY-MM-DD): { id, date, time: '18:00', timeEnd: '19:00', startTime, endTime, price }
export async function getSlots(fieldId, date) {
  const query = date ? `?date=${encodeURIComponent(date)}` : '';
  try {
    return (await call(`/fields/${encodeURIComponent(fieldId)}/slots${query}`)).slots;
  } catch (err) {
    if (err.status === 404) return [];
    throw err;
  }
}

// ---------- Аккаунт ----------

export async function register({ fullName, email, password, phone }) {
  return call('/auth/register', { method: 'POST', body: { fullName, email, password, phone } });
}

export async function login({ email, password }) {
  return call('/auth/login', { method: 'POST', body: { email, password } });
}

export async function getMe() {
  return (await call('/auth/me', { auth: true })).user;
}

// ---------- Брони (нужен вход) ----------

// Бронь одного или нескольких слотов подряд одного поля (всё или ничего).
// Возвращает { bookings: [...], totalPrice }: сумма посчитана сервером.
export async function createBooking(slotIds) {
  const ids = Array.isArray(slotIds) ? slotIds : [slotIds];
  const { bookings, totalPrice } = await call('/bookings', { method: 'POST', body: { slotIds: ids }, auth: true });
  return { bookings, totalPrice };
}

export async function cancelBooking(bookingId) {
  return (await call(`/bookings/${bookingId}/cancel`, { method: 'POST', auth: true })).booking;
}

export async function getMyBookings() {
  return (await call('/bookings/my', { auth: true })).bookings;
}

// ---------- Управление полями (owner/admin) ----------

// data: { name, sport, district, address, description, pricePerHour, latitude, longitude }
export async function createField(data) {
  return (await call('/fields', { method: 'POST', body: data, auth: true })).field;
}

export async function updateField(id, data) {
  return (await call(`/fields/${encodeURIComponent(id)}`, { method: 'PUT', body: data, auth: true })).field;
}

// ---------- AI-поиск ----------

// { query: 'крытый манеж 6×6 в Асанбае сегодня' } понять текст, либо { filters } пересчитать готовые условия
export async function aiSearch(body) {
  return call('/ai-search', { method: 'POST', body });
}

// messages: [{ role: 'user'|'assistant', content }]. Ответ: { reply, matchedFields, matchedGames, suggestions, needsClarification }
export async function aiChat(messages) {
  return call('/ai-chat', { method: 'POST', body: { messages } });
}

// ---------- Сборы на игру («Найти игроков») ----------

// Список и детали открыты всем; если пользователь вошёл, токен прикладывается (auth: 'optional'),
// чтобы сервер показал «вы записаны» и открыл контакт организатора.
// filters: { format, level, date: 'YYYY-MM-DD', fieldId, onlyFree: true }
export async function getGames(filters = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v === undefined || v === '' || v === false) continue;
    params.set(k, v === true ? '1' : v);
  }
  const query = params.toString();
  return (await call(`/games${query ? `?${query}` : ''}`, { auth: 'optional' })).games;
}

export async function getMyGames() {
  return (await call('/games/mine', { auth: true })).games;
}

// Игра или null, если такой нет.
export async function getGame(id) {
  try {
    return (await call(`/games/${encodeURIComponent(id)}`, { auth: 'optional' })).game;
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

// data: { bookingIds, format, playersHave, level, comment, contactType, contactValue }
export async function createGame(data) {
  return (await call('/games', { method: 'POST', body: data, auth: true })).game;
}

export async function joinGame(id) {
  return (await call(`/games/${id}/join`, { method: 'POST', auth: true })).game;
}

export async function leaveGame(id) {
  return (await call(`/games/${id}/join`, { method: 'DELETE', auth: true })).game;
}

export async function cancelGame(id) {
  return (await call(`/games/${id}/cancel`, { method: 'POST', auth: true })).game;
}

// Оценка игрока после игры: stars от 1 до 5. Возвращает обновлённую игру.
export async function rateGame(id, userId, stars) {
  return (await call(`/games/${id}/ratings`, { method: 'POST', body: { userId, stars }, auth: true })).game;
}
