-- =====================================================================
-- Система аренды спортивных полей: схема БД (PostgreSQL 13+)
-- Таблицы: users, fields, slots, bookings, games, game_bookings, game_players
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

-- Часовые слоты 08:00-22:00 по местному времени (Asia/Bishkek) на 14 дней вперёд.
-- До 18:00 цена поля, с 18:00 вечерний тариф (освещение), сом/час.
-- Тарифы заданы списком прямо в запросе (не временной таблицей): так файл работает и в SQL Editor Supabase.
INSERT INTO slots (field_id, start_time, end_time, price)
SELECT f.id,
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek',
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h + 1)) AT TIME ZONE 'Asia/Bishkek',
       CASE WHEN h >= 18 THEN e.price ELSE f.price_per_hour END
FROM fields f
JOIN (VALUES
    ('Динамо', 1500::numeric),
    ('Arena', 2500),
    ('Bilimkana Arena', 4500),
    ('Душанбинка', 2200),
    ('Локомотив', 4500),
    ('Дарбаза', 2000),
    ('Real', 2500),
    ('9999', 1800),
    ('Bilimkana Sport Space', 3500)
) AS e(name, price) ON e.name = f.name
CROSS JOIN generate_series(0, 13) AS d
CROSS JOIN generate_series(8, 21) AS h;

COMMIT;

-- ---------------------------------------------------------------------
-- Сборы на игру (таблицы и демо-сборы). Отдельно для старой БД: db/games.sql
-- ---------------------------------------------------------------------
BEGIN;

DO $$ BEGIN CREATE TYPE game_level   AS ENUM ('beginner', 'amateur', 'advanced');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE game_status  AS ENUM ('open', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE contact_type AS ENUM ('telegram', 'whatsapp', 'phone');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Сбор на игру. «Команда собрана» и «игра прошла» не хранятся, а считаются из чисел и времени
-- (так статус не может устареть): full = нет свободных мест, finished = ends_at в прошлом.
CREATE TABLE IF NOT EXISTS games (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organizer_id    BIGINT         NOT NULL REFERENCES users (id)  ON DELETE RESTRICT,
    field_id        BIGINT         NOT NULL REFERENCES fields (id) ON DELETE CASCADE,
    starts_at       TIMESTAMPTZ    NOT NULL,            -- копия из броней организатора
    ends_at         TIMESTAMPTZ    NOT NULL,
    format          SMALLINT       NOT NULL CHECK (format BETWEEN 5 AND 8),   -- 5 = 5×5
    players_total   SMALLINT       NOT NULL,            -- всего игроков = формат × 2
    players_have    SMALLINT       NOT NULL,            -- уже есть при создании (с организатором)
    level           game_level     NOT NULL,
    comment         VARCHAR(300),
    contact_type    contact_type   NOT NULL,
    contact_value   VARCHAR(100)   NOT NULL,
    total_price     NUMERIC(10, 2) NOT NULL CHECK (total_price >= 0),  -- сумма по броням, в сомах
    status          game_status    NOT NULL DEFAULT 'open',
    created_at      TIMESTAMPTZ    NOT NULL DEFAULT now(),
    cancelled_at    TIMESTAMPTZ,
    CONSTRAINT games_time_check    CHECK (ends_at > starts_at),
    CONSTRAINT games_total_check   CHECK (players_total = format * 2),
    CONSTRAINT games_have_check    CHECK (players_have >= 1 AND players_have < players_total),
    CONSTRAINT games_cancel_check  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS games_upcoming_idx  ON games (starts_at) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS games_organizer_idx ON games (organizer_id);

-- Какие брони обеспечивают игру. Одна бронь может быть только в одном активном сборе.
-- Когда сбор отменяют, связь удаляется, и бронь можно использовать для нового сбора.
CREATE TABLE IF NOT EXISTS game_bookings (
    game_id    BIGINT NOT NULL REFERENCES games (id)    ON DELETE CASCADE,
    booking_id BIGINT NOT NULL REFERENCES bookings (id) ON DELETE RESTRICT,
    PRIMARY KEY (game_id, booking_id),
    CONSTRAINT game_bookings_booking_uq UNIQUE (booking_id)
);

-- Игроки, которые присоединились (организатор входит в players_have и сюда не записывается).
CREATE TABLE IF NOT EXISTS game_players (
    game_id   BIGINT      NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    user_id   BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, user_id)
);

CREATE INDEX IF NOT EXISTS game_players_user_idx ON game_players (user_id);

-- Оценки игроков после игры: 1-5 звёзд, один игрок оценивает другого один раз за игру.
CREATE TABLE IF NOT EXISTS player_ratings (
    game_id    BIGINT      NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    rater_id   BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    ratee_id   BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    stars      SMALLINT    NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, rater_id, ratee_id),
    CONSTRAINT player_ratings_stars_check CHECK (stars BETWEEN 1 AND 5),
    CONSTRAINT player_ratings_self_check  CHECK (rater_id <> ratee_id)
);

CREATE INDEX IF NOT EXISTS player_ratings_ratee_idx ON player_ratings (ratee_id);

COMMIT;

-- =====================================================================
-- ДЕМО-СБОРЫ НА ПОЛЯХ БИШКЕКА (можно удалить)
-- Нужны демо-площадки из schema.sql: если их нет, блок ничего не делает.
-- Контакты вымышленные. Игры стоят на 1-6 дней вперёд от дня запуска скрипта.
-- =====================================================================

BEGIN;

INSERT INTO users (full_name, email, phone, password_hash, role) VALUES
    ('Айбек Тургунов',   'demo.aibek@example.com',   NULL, 'demo-hash', 'player'),
    ('Нурлан Исаев',     'demo.nurlan@example.com',  NULL, 'demo-hash', 'player'),
    ('Эмир Касымов',     'demo.emir@example.com',    NULL, 'demo-hash', 'player'),
    ('Адилет Бекмуратов','demo.adilet@example.com',  NULL, 'demo-hash', 'player'),
    ('Данияр Осмонов',   'demo.daniyar@example.com', NULL, 'demo-hash', 'player'),
    ('Тимур Алиев',      'demo.timur@example.com',   NULL, 'demo-hash', 'player'),
    ('Мирлан Жумабаев',  'demo.mirlan@example.com',  NULL, 'demo-hash', 'player'),
    ('Бекзат Сыдыков',   'demo.bekzat@example.com',  NULL, 'demo-hash', 'player'),
    ('Улан Абдыкадыров', 'demo.ulan@example.com',    NULL, 'demo-hash', 'player'),
    ('Дастан Мусаев',    'demo.dastan@example.com',  NULL, 'demo-hash', 'player'),
    ('Чынгыз Уметов',    'demo.chyngyz@example.com', NULL, 'demo-hash', 'player'),
    ('Азамат Курманов',  'demo.azamat@example.com',  NULL, 'demo-hash', 'player')
ON CONFLICT (lower(email)) DO NOTHING;

DO $demo$
DECLARE
    g           RECORD;
    v_field     BIGINT;
    v_org       BIGINT;
    v_start     TIMESTAMPTZ;
    v_end       TIMESTAMPTZ;
    v_slots     BIGINT[];
    v_total     NUMERIC;
    v_game      BIGINT;
    v_booking   BIGINT;
    v_slot      RECORD;
    v_email     TEXT;
BEGIN
    FOR g IN
        SELECT * FROM (VALUES
          -- поле, дней вперёд, час начала, часов, формат, уже есть, уровень, комментарий, тип контакта, контакт, организатор, присоединились
          ('Динамо',                 1, 19, 2, 5, 6,  'amateur',  'Нужен вратарь, скидываемся поровну. Мяч есть.',            'telegram', 'aibek_bishkek',  'aibek',   ARRAY['nurlan']),
          ('Arena',                  1, 21, 1, 6, 8,  'beginner', 'Играем для удовольствия, без грубой борьбы. Приходите в сменке.', 'whatsapp', '+996555010102', 'emir',    ARRAY['adilet','daniyar']),
          ('Real',                   2, 20, 2, 7, 10, 'advanced', 'Нужны два защитника. Играем в полную силу, свои манишки.', 'telegram', 'timur_football',  'timur',   ARRAY['mirlan','bekzat']),
          ('Дарбаза',                2, 18, 1, 5, 7,  'amateur',  'Лёгкая игра после работы.',                                'phone',    '+996555010104', 'adilet',  ARRAY['ulan','dastan','chyngyz']),
          ('9999',                   3, 19, 1, 5, 4,  'beginner', 'Новичкам рады, объясним правила. Мяч свой.',               'telegram', 'nurlan_9999',    'nurlan',  ARRAY[]::TEXT[]),
          ('Bilimkana Sport Space',  3, 20, 2, 8, 12, 'amateur',  'Большое поле, нужны ещё четверо. Делим аренду на всех.',   'whatsapp', '+996555010106', 'daniyar', ARRAY['azamat']),
          ('Душанбинка',             4, 18, 1, 5, 5,  'amateur',  NULL,                                                       'telegram', 'mirlan_kg',      'mirlan',  ARRAY['emir']),
          ('Динамо',                 4, 10, 2, 6, 6,  'advanced', 'Утренняя игра по будням, вратарь у нас есть, нужна замена.', 'phone',   '+996555010108', 'bekzat',  ARRAY['timur','azamat']),
          ('Arena',                  5, 19, 2, 7, 11, 'amateur',  'Играем каждую неделю, ищем постоянных игроков.',           'telegram', 'ulan_arena',     'ulan',    ARRAY['aibek']),
          ('Real',                   6, 21, 1, 5, 9,  'amateur',  'Не хватает одного! Кто свободен?',                         'whatsapp', '+996555010110', 'dastan',  ARRAY[]::TEXT[])
        ) AS t(field_name, day_off, start_h, hours, fmt, have, lvl, cmt, c_type, c_value, org, joiners)
    LOOP
        SELECT id INTO v_field FROM fields WHERE name = g.field_name ORDER BY id LIMIT 1;
        SELECT id INTO v_org   FROM users  WHERE lower(email) = 'demo.' || g.org || '@example.com';
        CONTINUE WHEN v_field IS NULL OR v_org IS NULL;

        v_start := ((now() AT TIME ZONE 'Asia/Bishkek')::date + g.day_off + make_interval(hours => g.start_h)) AT TIME ZONE 'Asia/Bishkek';
        v_end   := v_start + make_interval(hours => g.hours);

        -- повторный запуск: такой сбор уже есть
        CONTINUE WHEN EXISTS (SELECT 1 FROM games WHERE organizer_id = v_org AND field_id = v_field AND starts_at = v_start);

        SELECT array_agg(s.id ORDER BY s.start_time), sum(s.price) INTO v_slots, v_total
          FROM slots s
         WHERE s.field_id = v_field AND s.start_time >= v_start AND s.end_time <= v_end
           AND NOT s.is_blocked
           AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.id AND b.status = 'confirmed');
        -- слотов нет или часть занята: пропускаем (игру без брони не создаём)
        CONTINUE WHEN v_slots IS NULL OR array_length(v_slots, 1) <> g.hours;

        INSERT INTO games (organizer_id, field_id, starts_at, ends_at, format, players_total, players_have,
                           level, comment, contact_type, contact_value, total_price)
        VALUES (v_org, v_field, v_start, v_end, g.fmt, g.fmt * 2, g.have,
                g.lvl::game_level, g.cmt, g.c_type::contact_type, g.c_value, v_total)
        RETURNING id INTO v_game;

        FOR v_slot IN SELECT s.id, s.price FROM slots s WHERE s.id = ANY (v_slots) ORDER BY s.start_time LOOP
            INSERT INTO bookings (user_id, slot_id, total_price) VALUES (v_org, v_slot.id, v_slot.price)
            RETURNING id INTO v_booking;
            INSERT INTO game_bookings (game_id, booking_id) VALUES (v_game, v_booking);
        END LOOP;

        FOREACH v_email IN ARRAY g.joiners LOOP
            INSERT INTO game_players (game_id, user_id)
            SELECT v_game, u.id FROM users u WHERE lower(u.email) = 'demo.' || v_email || '@example.com';
        END LOOP;
    END LOOP;
END
$demo$;

COMMIT;

-- ---------------------------------------------------------------------
-- Данные для умного поиска (крытость, форматы, микрорайоны, демо-площадки). Для старой БД: db/ai-search.sql
-- ---------------------------------------------------------------------
BEGIN;

ALTER TABLE fields ADD COLUMN IF NOT EXISTS is_indoor BOOLEAN;      -- NULL = не указано
ALTER TABLE fields ADD COLUMN IF NOT EXISTS formats   TEXT[];       -- {'5x5','6x6','7x7','11x11'}, NULL = не указано
ALTER TABLE fields ADD COLUMN IF NOT EXISTS area      VARCHAR(60);  -- микрорайон или ориентир: Асанбай, Джал, Центр...

-- Допустимые форматы: проверяем только значения (NULL разрешён)
DO $$ BEGIN
    ALTER TABLE fields ADD CONSTRAINT fields_formats_check
        CHECK (formats IS NULL OR formats <@ ARRAY['5x5', '6x6', '7x7', '11x11']::text[]);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Признаки демо-площадок Бишкека. Значения ПРИБЛИЗИТЕЛЬНЫЕ (по названию, адресу и координатам),
-- а не данные площадок: перед реальным запуском их уточняют владельцы через форму поля.
-- Обновляем только то, что ещё не заполнено, чтобы не затирать правки владельцев.
UPDATE fields f SET is_indoor = v.indoor, formats = v.formats, area = v.area
FROM (VALUES
    ('Динамо',                FALSE, ARRAY['5x5','6x6','7x7'],  'Центр'),
    ('Arena',                 FALSE, ARRAY['5x5','6x6'],        'Южные микрорайоны'),
    ('Bilimkana Arena',       TRUE, NULL::text[],              'Центр'),
    ('Душанбинка',            FALSE, ARRAY['5x5'],              'Центр'),
    ('Локомотив',             NULL::boolean, NULL::text[],             NULL),
    ('Дарбаза',               FALSE, ARRAY['5x5','6x6'],        'Джал'),
    ('Real',                  FALSE, ARRAY['5x5','6x6','7x7'],  'Центр'),
    ('9999',                  FALSE, ARRAY['5x5','6x6'],        'Центр'),
    ('Bilimkana Sport Space', FALSE, ARRAY['5x5','6x6','7x7'],  'Южные микрорайоны')
) AS v(name, indoor, formats, area)
WHERE f.name = v.name AND f.is_indoor IS NULL AND f.formats IS NULL AND f.area IS NULL;

-- Три ДЕМО-площадки, чтобы примеры вроде «крытый манеж 6×6 в Асанбае после 20:00» находили результат.
-- Это вымышленные объекты (в названии «демо»), адреса и точки приблизительные.
INSERT INTO fields (owner_id, name, description, sport, district, address, latitude, longitude, price_per_hour,
                    is_indoor, formats, area)
SELECT u.id, v.name, v.description, 'football', NULL, v.address, v.lat, v.lng, v.price, v.indoor, v.formats, v.area
FROM (VALUES
    ('Асанбай Манеж (демо)', 'Демо-площадка для примера поиска: крытый манеж, не реальный объект. Цены ориентировочные.',
        'мкр Асанбай (демо-адрес)', 42.8387, 74.5258, 2000, TRUE,  ARRAY['5x5','6x6'],         'Асанбай',   2800),
    ('Джал Арена Крытая (демо)', 'Демо-площадка для примера поиска: крытое поле, не реальный объект. Цены ориентировочные.',
        'мкр Джал (демо-адрес)',   42.8462, 74.5445, 2200, TRUE,  ARRAY['5x5','6x6','7x7'],    'Джал',      3600),
    ('Восток-5 Мини-футбол (демо)', 'Демо-площадка для примера поиска: открытое поле, не реальный объект. Цены ориентировочные.',
        'мкр Восток-5 (демо-адрес)', 42.8601, 74.6478, 1200, FALSE, ARRAY['5x5','6x6'],        'Восток-5',  1800)
) AS v(name, description, address, lat, lng, price, indoor, formats, area, evening)
CROSS JOIN (SELECT id FROM users WHERE lower(email) = 'owner@example.com') u
WHERE NOT EXISTS (SELECT 1 FROM fields x WHERE x.name = v.name);

-- Слоты демо-площадок: 14 дней, 08:00-22:00 по Бишкеку, с 18:00 вечерний тариф
INSERT INTO slots (field_id, start_time, end_time, price)
SELECT f.id,
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek',
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h + 1)) AT TIME ZONE 'Asia/Bishkek',
       CASE WHEN h >= 18 THEN e.evening ELSE f.price_per_hour END
FROM fields f
JOIN (VALUES ('Асанбай Манеж (демо)', 2800), ('Джал Арена Крытая (демо)', 3600), ('Восток-5 Мини-футбол (демо)', 1800)) AS e(name, evening)
  ON e.name = f.name
CROSS JOIN generate_series(0, 13) AS d
CROSS JOIN generate_series(8, 21) AS h
WHERE ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek' > now()
ON CONFLICT (field_id, start_time) DO NOTHING;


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
