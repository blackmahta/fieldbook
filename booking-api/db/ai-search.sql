-- =====================================================================
-- Данные для умного поиска полей: крытость, форматы игры, микрорайон.
-- Скрипт можно запускать повторно. Существующая БД: psql -d <база> -f db/ai-search.sql
-- Новая БД: этот же блок уже включён в schema.sql.
-- =====================================================================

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
