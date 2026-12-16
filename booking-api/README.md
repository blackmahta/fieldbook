# API бронирования полей

Node.js 20+ · Express · PostgreSQL. Создание и отмена брони с проверкой занятости.

## Запуск

```bash
createdb fields
psql fields -f db/schema.sql        # схема + демо-данные
cp .env.example .env                # поправьте DATABASE_URL и JWT_SECRET
npm install
npm run dev                         # http://localhost:8000
npm run token -- 3 player           # JWT для пользователя id=3 (только для разработки)
```

Тесты (нужна БД со схемой): `DATABASE_URL=postgres://... npm test`

## Production

Все настройки читаются из переменных окружения, список с пояснениями в `.env.example`. При `NODE_ENV=production`
сервис не стартует, если `JWT_SECRET` короче 32 символов или похож на заготовку, а `CORS_ORIGIN` пуст или не https.
Есть `GET /health`, заголовки `nosniff` и `no-store` на API, ограничение попыток входа и регистрации с одного IP
(по умолчанию 20 за 15 минут, ответ `429 rate_limited`). SSL к базе настраивается через `DATABASE_SSL`.
Пошаговый деплой: `fieldbook/DEPLOY.md` (Render + Supabase + Vercel), конфиг сервиса: `render.yaml`.

## Эндпоинты

Эндпоинты `/api/fields...` открыты. Для `/api/bookings...` нужен заголовок `Authorization: Bearer <JWT>` (payload: `sub` = id пользователя, `role`).

| Метод | URL | Что делает |
|---|---|---|
| POST | `/api/auth/register` | Регистрация `{fullName, email, password}` (пароль от 8 символов) → 201 `{token, user}`. Роль всегда `player` |
| POST | `/api/auth/login` | Вход `{email, password}` → `{token, user}` |
| GET | `/api/auth/me` | Текущий пользователь по токену |
| GET | `/api/fields` | Список полей (без токена). Фильтры: `?sport=football&district=...&q=текст` |
| GET | `/api/fields/:id` | Детали поля (без токена) |
| GET | `/api/fields/:id/slots?date=YYYY-MM-DD` | Свободные слоты поля, дата по местному времени (`APP_TZ`) |
| POST | `/api/fields` | Создать поле (owner/admin, нужен токен). Тело: `name, sport, address, pricePerHour`, необязательно `district, description, latitude, longitude`. Слоты 08:00-22:00 на 14 дней создаются автоматически |
| PUT | `/api/fields/:id` | Изменить поле (его владелец или admin). Передайте только изменяемые поля; `latitude/longitude: null` убирает точку |
| POST | `/api/bookings` | Создать бронь. Тело: `{"slotId": 123}` → 201 `{booking}` |
| POST | `/api/bookings/:id/cancel` | Отменить бронь → 200 `{booking}` |
| GET | `/api/bookings/my` | Мои брони со временем и полем |
| GET | `/health` | Проверка, что сервер жив |

Ошибки: `{"error": {"code": "...", "message": "..."}}`

| Статус | code | Когда |
|---|---|---|
| 400 | validation_error / invalid_json | неверный slotId / id, битый JSON |
| 401 | unauthorized | нет или неверный токен |
| 404 | slot_not_found / booking_not_found | нет слота; чужая бронь (не раскрываем её существование) |
| 409 | slot_taken | слот уже забронирован |
| 409 | slot_unavailable | слот закрыт владельцем или поле выключено |
| 409 | slot_in_past | слот уже начался |
| 409 | already_cancelled | бронь уже отменена |
| 409 | too_late | слот начался, игрок отменить не может (админ может) |

## Как защищено от двойного бронирования

1. Транзакция с `SELECT ... FOR UPDATE` по строке слота: параллельные запросы на один слот выстраиваются в очередь.
2. Проверка «нет подтверждённой брони» уже под блокировкой.
3. Страховка в БД: частичный уникальный индекс `bookings_one_active_per_slot_uq` (23505 превращается в 409).

Тест `гонка` отправляет 12 одновременных запросов на один слот: ровно один 201, остальные 409.

## Кто может отменить
Автор брони, владелец поля, админ. Отмена освобождает слот: его можно забронировать снова.

## Вход
Пароли хранятся только в виде хэша (scrypt). Токен JWT живёт 7 дней. Демо-пользователи из `schema.sql` (admin/owner/player@example.com) войти не могут: у них вместо хэша заглушка. Зарегистрируйте нового пользователя через `/api/auth/register`.

## Данные: реальные площадки Бишкека

Демо-данные в `db/schema.sql` это реальные площадки Бишкека (Динамо, Arena, Душанбинка, Дарбаза, Real, 9999,
Bilimkana Sport Space, Bilimkana Arena, Локомотив). Названия, адреса и координаты взяты из 2ГИС.
**Цены ориентировочные** (кроме дневной цены «Динамо»), это не прайс площадок. Слоты: до 18:00 цена поля, с 18:00 вечерний тариф.

Обновить уже созданную базу, не пересоздавая её: `db/bishkek-update.sql` (брони сохраняются, можно запускать повторно).

### Расширить базу из OpenStreetMap

```
node scripts/import-osm-fields.js --out db/osm-fields.sql      # скачать футбольные площадки Бишкека
psql <база> -f db/osm-fields.sql                                # загрузить (повторный запуск дублей не создаёт)
```
Параметры: `--format json`, `--input файл.json` (без сети), `--price 1500`, `--owner-id 2`, `--all` (включить поля без названия).
В OSM нет цен и районов: цена ставится по умолчанию, владелец правит её потом. Данные © участники OpenStreetMap (ODbL).
