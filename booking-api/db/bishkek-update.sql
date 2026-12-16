-- Однократное обновление уже созданной базы: заменяет демо-поля реальными площадками Бишкека.
-- Запуск (PowerShell, подставь имя своей базы вместо fields, если оно другое):
--   cd C:\Users\User\Desktop\booking-api
--   $env:PGCLIENTENCODING="UTF8"
--   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -d fields -f db/bishkek-update.sql
--
-- Что делает:
--  1) пять старых демо-полей (по названиям Арена Центр, Северный стадион, Баскет-холл, Волей-парк,
--     Теннис-клуб) переписываются на первые пять площадок: id сохраняются, поэтому твои брони остаются;
--  2) недостающие площадки добавляются;
--  3) для всех площадок досоздаются слоты на 14 дней и обновляются цены ещё не забронированных
--     будущих слотов (до 18:00 цена поля, с 18:00 вечерний тариф).
-- Названия, адреса и координаты по данным 2ГИС; цены ориентировочные (демо).
-- Скрипт можно запускать повторно: дублей не будет.

BEGIN;

CREATE TEMP TABLE new_venues (
    name TEXT, old_name TEXT, description TEXT, sport sport_type, district TEXT, address TEXT,
    latitude NUMERIC(9, 6), longitude NUMERIC(9, 6), price NUMERIC(10, 2), evening_price NUMERIC(10, 2)
);

INSERT INTO new_venues VALUES
    ('Динамо', 'Арена Центр', 'Спортивный комплекс: современное покрытие, ночное освещение, душевые. Аренда футбольного поля до 18:00 от 1000 сом в час. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'Ташкумырская ул., 2а', 42.840590, 74.590129, 1000, 1500),
    ('Arena', 'Северный стадион', 'Футбольное поле. Работает ежедневно с 09:00 до 03:00. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'ул. Саякбая Каралаева, 62/2', 42.826510, 74.632370, 1800, 2500),
    ('Bilimkana Arena', 'Баскет-холл', 'Спортивный комплекс с залом: волейбол, баскетбол. Цены в демо-версии ориентировочные.', 'volleyball', NULL, 'пр. Чынгыза Айтматова, 1а', 42.859066, 74.586174, 3000, 4500),
    ('Душанбинка', 'Волей-парк', 'Мини-футбольное поле. Работает ежедневно с 09:00 до 03:00. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'ул. Токтоналиева, 84/2', 42.838888, 74.591444, 1500, 2200),
    ('Локомотив', 'Теннис-клуб', 'Спортивно-оздоровительный комплекс: фитнес, крытый каток, аренда спортивных площадок. Цены в демо-версии ориентировочные.', 'other', 'Ленинский', 'ул. Алыкула Осмонова, 1', 42.861507, 74.540597, 3500, 4500),
    ('Дарбаза', NULL, 'Футбольный клуб. Работает ежедневно с 09:00 до 03:00. Цены в демо-версии ориентировочные.', 'football', 'Ленинский', 'ул. Тимура Фрунзе, 126', 42.847109, 74.535857, 1500, 2000),
    ('Real', NULL, 'Футбольное поле. Работает по предварительной записи, с 06:30 до 22:30. Цены в демо-версии ориентировочные.', 'football', 'Свердловский', 'ул. Токтогула, 66а', 42.870382, 74.613347, 1800, 2500),
    ('9999', NULL, 'Футбольное поле. Работает ежедневно с 09:00 до 22:00. Цены в демо-версии ориентировочные.', 'football', 'Свердловский', 'ул. Ибраимова, 26/2', 42.864024, 74.614812, 1200, 1800),
    ('Bilimkana Sport Space', NULL, 'Спортивные площадки: футбол, волейбол, баскетбол, единоборства. Цены в демо-версии ориентировочные.', 'football', 'Октябрьский', 'ул. Бейшена Егимбаева, 145', 42.813723, 74.647312, 2500, 3500);

-- 1) переписываем старые демо-поля (на повторном запуске их уже нет, и это нормально)
UPDATE fields f
   SET name = v.name, description = v.description, sport = v.sport, district = v.district,
       address = v.address, latitude = v.latitude, longitude = v.longitude,
       price_per_hour = v.price, photo_url = NULL, is_active = TRUE
  FROM new_venues v
 WHERE f.name = v.old_name;

-- 2) добавляем те площадки, которых ещё нет (по названию и адресу)
INSERT INTO fields (owner_id, name, description, sport, district, address, latitude, longitude, price_per_hour)
SELECT COALESCE((SELECT id FROM users WHERE email = 'owner@example.com'), (SELECT min(id) FROM users WHERE role IN ('owner', 'admin'))),
       v.name, v.description, v.sport, v.district, v.address, v.latitude, v.longitude, v.price
  FROM new_venues v
 WHERE NOT EXISTS (SELECT 1 FROM fields f WHERE f.name = v.name AND f.address = v.address);

-- 3) слоты: недостающие на 14 дней вперёд (08:00-22:00 по Бишкеку), будущие свободные получают тариф
INSERT INTO slots (field_id, start_time, end_time, price)
SELECT f.id,
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek',
       ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h + 1)) AT TIME ZONE 'Asia/Bishkek',
       CASE WHEN h >= 18 THEN v.evening_price ELSE v.price END
  FROM new_venues v
  JOIN fields f ON f.name = v.name AND f.address = v.address
 CROSS JOIN generate_series(0, 13) AS d
 CROSS JOIN generate_series(8, 21) AS h
 WHERE ((now() AT TIME ZONE 'Asia/Bishkek')::date + d + make_interval(hours => h)) AT TIME ZONE 'Asia/Bishkek' > now()
ON CONFLICT (field_id, start_time) DO NOTHING;

UPDATE slots s
   SET price = CASE WHEN extract(hour FROM s.start_time AT TIME ZONE 'Asia/Bishkek') >= 18 THEN v.evening_price ELSE v.price END
  FROM fields f
  JOIN new_venues v ON v.name = f.name AND v.address = f.address
 WHERE s.field_id = f.id
   AND s.start_time > now()
   AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.id AND b.status = 'confirmed');

COMMIT;

-- Проверка:
--   SELECT id, name, district, address, latitude, longitude, price_per_hour FROM fields ORDER BY id;
