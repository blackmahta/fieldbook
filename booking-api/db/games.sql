-- =====================================================================
-- Сборы на игру («Найти игроков / Собрать команду»)
-- Скрипт можно запускать повторно: ничего не дублируется и не стирается.
-- Новая БД: этот же блок уже включён в schema.sql.
-- Существующая БД:  psql -d <имя_базы> -f db/games.sql
-- Нужны таблицы users, fields, slots, bookings (schema.sql).
-- =====================================================================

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
