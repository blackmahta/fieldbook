# FieldBook: фронтенд

React 19 + Vite 8 + react-router. Карта: Leaflet и OpenStreetMap. Работает с API из папки `booking-api`.

## Запуск

```bash
npm install
cp .env.example .env     # VITE_API_URL=http://localhost:8000/api
npm run dev              # http://localhost:5173
```

Бэкенд должен быть запущен (`booking-api`, порт 8000), иначе список полей не загрузится.

## Команды

| Команда | Что делает |
| --- | --- |
| `npm run dev` | сервер разработки |
| `npm run build` | продакшен-сборка в `dist/` |
| `npm run preview` | посмотреть собранный `dist/` локально |
| `npm run lint` | проверка кода (oxlint) |

## Переменные окружения

См. `.env.example`. `VITE_*` подставляются **при сборке**: после смены значения на хостинге нужен Redeploy.
Продакшен-сборка без `VITE_API_URL` останавливается с понятной ошибкой, чтобы в сайт не попал localhost.

## Деплой

Фронтенд на Vercel (SPA-перенаправление уже в `vercel.json`). Пошагово: `DEPLOY.md`.
