-- =====================================================================
-- Система аренды спортивных полей: схема БД (PostgreSQL 13+)
-- Таблицы: users, fields, slots, bookings
-- =====================================================================

BEGIN;

-- ---------- Типы ----------
CREATE TYPE user_role      AS ENUM ('player', 'owner', 'admin');
CREATE TYPE sport_type     AS ENUM ('football', 'basketball', 'volleyball', 'tennis', 'other');
CREATE TYPE booking_status AS ENUM ('confirmed', 'cancelled');

-- ---------- Пользователи ----------
CREATE TABLE users (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name     VARCHAR(120) NOT NULL,
    email         VARCHAR(255) NOT NULL,
    phone         VARCHAR(30),
    password_hash TEXT         NOT NULL,           -- хранить только хэш (bcrypt/argon2), не пароль
    role          user_role    NOT NULL DEFAULT 'player',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- email уникален без учёта регистра
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

-- ---------- Спортивные поля ----------
CREATE TABLE fields (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id       BIGINT        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    name           VARCHAR(150)  NOT NULL,
    description    TEXT,
    sport          sport_type    NOT NULL,
    district       VARCHAR(100),                   -- район (для фильтра)
    address        VARCHAR(255)  NOT NULL,
    latitude       NUMERIC(9, 6),                  -- широта для карты (NULL = точка не указана)
    longitude      NUMERIC(9, 6),
    price_per_hour NUMERIC(10, 2) NOT NULL CHECK (price_per_hour >= 0),
    photo_url      TEXT,
    is_active      BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX fields_owner_idx          ON fields (owner_id);
CREATE INDEX fields_sport_district_idx ON fields (sport, district) WHERE is_active;

-- ---------- Слоты времени ----------
-- Один слот = один интервал аренды конкретного поля.
CREATE TABLE slots (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    field_id   BIGINT         NOT NULL REFERENCES fields (id) ON DELETE CASCADE,
    start_time TIMESTAMPTZ    NOT NULL,
    end_time   TIMESTAMPTZ    NOT NULL,
    price      NUMERIC(10, 2) NOT NULL CHECK (price >= 0),  -- цена слота (по умолчанию = цена поля)
    is_blocked BOOLEAN        NOT NULL DEFAULT FALSE,       -- владелец закрыл слот вручную
    CONSTRAINT slots_time_check CHECK (end_time > start_time),
    CONSTRAINT slots_field_start_uq UNIQUE (field_id, start_time)
);

CREATE INDEX slots_field_time_idx ON slots (field_id, start_time);

-- ---------- Бронирования ----------
CREATE TABLE bookings (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      BIGINT         NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    slot_id      BIGINT         NOT NULL REFERENCES slots (id) ON DELETE RESTRICT,
    status       booking_status NOT NULL DEFAULT 'confirmed',
    total_price  NUMERIC(10, 2) NOT NULL CHECK (total_price >= 0),  -- цена фиксируется на момент брони
    created_at   TIMESTAMPTZ    NOT NULL DEFAULT now(),
    cancelled_at TIMESTAMPTZ,
    CONSTRAINT bookings_cancel_check
        CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

-- Защита от двойной брони: на один слот только одна подтверждённая бронь.
-- Отменённые брони не мешают забронировать слот заново.
CREATE UNIQUE INDEX bookings_one_active_per_slot_uq
    ON bookings (slot_id) WHERE status = 'confirmed';

CREATE INDEX bookings_user_idx ON bookings (user_id, created_at DESC);

-- ---------- Представление: свободные слоты ----------
-- Свободен = не заблокирован владельцем, в будущем и без подтверждённой брони.
CREATE VIEW available_slots AS
SELECT s.id AS slot_id,
       s.field_id,
       f.name AS field_name,
       f.sport,
       f.district,
       s.start_time,
       s.end_time,
       s.price
FROM slots s
JOIN fields f ON f.id = s.field_id AND f.is_active
WHERE NOT s.is_blocked
  AND s.start_time > now()
  AND NOT EXISTS (
        SELECT 1 FROM bookings b
        WHERE b.slot_id = s.id AND b.status = 'confirmed'
  );

COMMIT;

-- =====================================================================
-- ТЕСТОВЫЕ ДАННЫЕ ДЛЯ ДЕМО (можно удалить)
-- password_hash здесь заглушка, а не настоящий хэш
-- =====================================================================

BEGIN;

INSERT INTO users (full_name, email, phone, password_hash, role) VALUES
    ('Админ Системы',   'admin@example.com', NULL,           'demo-hash', 'admin'),
    ('Владелец Полей',  'owner@example.com', '+996700000001', 'demo-hash', 'owner'),
    ('Игрок Тестовый',  'player@example.com','+996700000002', 'demo-hash', 'player');

-- Демо-поля: реальные площадки Бишкека (названия, адреса и координаты по данным 2ГИС).
-- Цены ориентировочные (кроме дневной цены «Динамо»): это демо, а не прайс площадок.
-- Владелец у всех демо-площадок один (owner@example.com), настоящих владельцев в системе нет.
INSERT INTO fields (owner_id, name, description, sport, district, address, latitude, longitude, price_per_hour) VALUES
    (2, 'Динамо', 'Спортивный комплекс: современное покрытие, ночное освещение, душевые. Аренда футбольного поля до 18:00 от 1000 сом в час. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'Ташкумырская ул., 2а', 42.840590, 74.590129, 1000),
    (2, 'Arena', 'Футбольное поле. Работает ежедневно с 09:00 до 03:00. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'ул. Саякбая Каралаева, 62/2', 42.826510, 74.632370, 1800),
    (2, 'Bilimkana Arena', 'Спортивный комплекс с залом: волейбол, баскетбол. Цены в демо-версии ориентировочные.', 'volleyball', NULL, 'пр. Чынгыза Айтматова, 1а', 42.859066, 74.586174, 3000),
    (2, 'Душанбинка', 'Мини-футбольное поле. Работает ежедневно с 09:00 до 03:00. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'ул. Токтоналиева, 84/2', 42.838888, 74.591444, 1500),
    (2, 'Локомотив', 'Спортивно-оздоровительный комплекс: фитнес, крытый каток, аренда спортивных площадок. Цены в демо-версии ориентировочные.', 'other', 'Ленинский', 'ул. Алыкула Осмонова, 1', 42.861507, 74.540597, 3500),
    (2, 'Дарбаза', 'Футбольный клуб. Работает ежедневно с 09:00 до 03:00. Цены в демо-версии ориентировочные.', 'football', 'Ленинский', 'ул. Тимура Фрунзе, 126', 42.847109, 74.535857, 1500),
    (2, 'Real', 'Футбольное поле. Работает по предварительной записи, с 06:30 до 22:30. Цены в демо-версии ориентировочные.', 'football', 'Свердловский', 'ул. Токтогула, 66а', 42.870382, 74.613347, 1800),
    (2, '9999', 'Футбольное поле. Работает ежедневно с 09:00 до 22:00. Цены в демо-версии ориентировочные.', 'football', 'Свердловский', 'ул. Ибраимова, 26/2', 42.864024, 74.614812, 1200),
    (2, 'Bilimkana Sport Space', 'Спортивные площадки: футбол, волейбол, баскетбол, единоборства. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'ул. Бейшена Егимбаева, 145', 42.813723, 74.647312, 2500);

-- Вечерний тариф (с 18:00 по местному времени), сом/час
CREATE TEMP TABLE demo_evening (name TEXT PRIMARY KEY, price NUMERIC(10,2));
INSERT INTO demo_evening VALUES
    ('Динамо', 1500),
    ('Arena', 2500),
    ('Bilimkana Arena', 4500),
    ('Душанбинка', 2200),
    ('Локомотив', 4500),
    ('Дарбаза', 2000),
    ('Real', 2500),
    ('9999', 1800),
    ('Bilimkana Sport Space', 3500);

-- Часовые слоты 08:00-22:00 по местному времени (Asia/Bishkek) на 14 дней вперёд.
-- До 18:00 цена поля, с 18:00 вечерний тариф (освещение).
INSERT INTO slots (field_id, start_time, end_time, price)
SELECT f.id,
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek',
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h + 1)) AT TIME ZONE 'Asia/Bishkek',
       CASE WHEN h >= 18 THEN e.price ELSE f.price_per_hour END
FROM fields f
JOIN demo_evening e ON e.name = f.name
CROSS JOIN generate_series(0, 13) AS d
CROSS JOIN generate_series(8, 21) AS h;

DROP TABLE demo_evening;

COMMIT;

-- =====================================================================
-- ПРИМЕРЫ ЗАПРОСОВ
-- =====================================================================

-- Свободные слоты поля на дату:
--   SELECT * FROM available_slots
--   WHERE field_id = 1 AND start_time::date = current_date + 1
--   ORDER BY start_time;

-- Создание брони (второй одновременный запрос на тот же слот упадёт
-- с нарушением уникального индекса bookings_one_active_per_slot_uq):
--   INSERT INTO bookings (user_id, slot_id, total_price)
--   SELECT 3, s.id, s.price FROM slots s
--   WHERE s.id = 10 AND NOT s.is_blocked AND s.start_time > now();

-- Отмена брони:
--   UPDATE bookings SET status = 'cancelled', cancelled_at = now()
--   WHERE id = 1 AND status = 'confirmed';

-- Мои бронирования:
--   SELECT b.id, f.name, s.start_time, s.end_time, b.total_price, b.status
--   FROM bookings b
--   JOIN slots  s ON s.id = b.slot_id
--   JOIN fields f ON f.id = s.field_id
--   WHERE b.user_id = 3
--   ORDER BY s.start_time DESC;
