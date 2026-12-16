const express = require('express');
const { ApiError } = require('./errors');
const { requireAuth } = require('./auth');
const { withTransaction } = require('./db');

// Названия видов спорта для интерфейса (в БД хранятся коды enum sport_type)
const SPORT_LABELS = {
  football: 'Футбол',
  basketball: 'Баскетбол',
  volleyball: 'Волейбол',
  tennis: 'Теннис',
  other: 'Другое',
};

const TZ = process.env.APP_TZ || 'Asia/Bishkek';

// Фото по умолчанию для полей без своего photo_url.
// Снимки с Unsplash (бесплатная лицензия Unsplash, ссылка на автора не обязательна).
// Хранятся как id: полный адрес собирается в photoUrl().
const SPORT_PHOTOS = {
  football: [
    '1517747614396-d21a78b850e8', // ночное поле с высоты, Izuddin Helmi Adnan
    '1780255440268-294ac67d0d9a', // мини-футбол на закате, Anton Borzenkov
    '1599207010336-73180970188c', // линия на искусственном газоне, Anders Nielsen
  ],
  basketball: [
    '1543267037-05134c9bff63', // синяя площадка у моря, Carles Rabada
    '1559369064-c4d65141e408', // зал с паркетом, Patrick Schöpflin
  ],
  volleyball: [
    '1562552052-af5955fe5ba2', // пляжный волейбол, Steven Abraham
  ],
  tennis: [
    '1600614282844-a885427b0c15', // корт в лесу, Yente Van Eynde
    '1786397160806-c71bf6aa4558', // синий корт с трибунами, Denise Jans
  ],
  other: [],
};

const photoUrl = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1000&q=70`;

// Фотографии поля: свои (photo_url) или набор по виду спорта.
// Поля одного вида спорта начинают с разных снимков, чтобы карточки не выглядели одинаково.
function photosFor(r) {
  if (r.photo_url) return [r.photo_url];
  const list = SPORT_PHOTOS[r.sport] || [];
  if (list.length === 0) return [];
  const shift = Number(r.id) % list.length;
  return [...list.slice(shift), ...list.slice(0, shift)].map(photoUrl);
}

const toField = (r) => ({
  id: r.id,
  name: r.name,
  sport: SPORT_LABELS[r.sport] || r.sport, // для отображения: «Футбол»
  sportCode: r.sport,                       // для фильтров: football
  district: r.district,
  address: r.address,
  pricePerHour: Number(r.price_per_hour),
  photoUrl: photosFor(r)[0] || null, // главное фото (для карточки)
  photos: photosFor(r),              // все фото (для галереи на странице поля)
  latitude: r.latitude === null ? null : Number(r.latitude),
  longitude: r.longitude === null ? null : Number(r.longitude),
  isIndoor: r.is_indoor === undefined ? null : r.is_indoor, // крытое: true, открытое: false, неизвестно: null
  formats: r.formats || [],                                  // ['5x5', '6x6']
  area: r.area || null,                                      // микрорайон: «Асанбай», «Джал»...
});

function parseId(value) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) {
    throw new ApiError(400, 'validation_error', 'id должен быть положительным целым числом');
  }
  return Number(value);
}

// Проверка, что строка — реальная календарная дата YYYY-MM-DD
function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(400, 'validation_error', 'date должна быть в формате YYYY-MM-DD');
  }
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new ApiError(400, 'validation_error', 'Такой даты не существует');
  }
  return value;
}

// ---------- Проверка тела запроса для создания и изменения поля ----------

const SPORT_CODES = Object.keys(SPORT_LABELS);
const FIELD_FORMATS = ['5x5', '6x6', '7x7', '11x11'];
const MAX_PRICE = 1_000_000;
const SLOT_DAYS = 14; // на сколько дней вперёд создаются слоты нового поля

function str(value, label, { min = 0, max, required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ApiError(400, 'validation_error', `${label}: обязательное поле`);
    return null;
  }
  if (typeof value !== 'string') throw new ApiError(400, 'validation_error', `${label}: нужна строка`);
  const v = value.trim();
  if (v.length < min || v.length > max) {
    throw new ApiError(400, 'validation_error', `${label}: от ${min} до ${max} символов`);
  }
  return v;
}

// Широта и долгота задаются вместе или не задаются совсем (null).
function parseCoords(lat, lng) {
  const empty = (v) => v === undefined || v === null || v === '';
  if (empty(lat) && empty(lng)) return { latitude: null, longitude: null };
  if (empty(lat) || empty(lng)) {
    throw new ApiError(400, 'validation_error', 'Координаты: укажите и latitude, и longitude');
  }
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || la < -90 || la > 90) {
    throw new ApiError(400, 'validation_error', 'latitude: число от -90 до 90');
  }
  if (!Number.isFinite(lo) || lo < -180 || lo > 180) {
    throw new ApiError(400, 'validation_error', 'longitude: число от -180 до 180');
  }
  // NUMERIC(9,6): 6 знаков после запятой
  return { latitude: Number(la.toFixed(6)), longitude: Number(lo.toFixed(6)) };
}

function parseFieldBody(body, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const out = {};

  if (!partial || has('name')) out.name = str(b.name, 'name', { min: 2, max: 150, required: true });
  if (!partial || has('address')) out.address = str(b.address, 'address', { min: 3, max: 255, required: true });
  if (!partial || has('description')) out.description = str(b.description, 'description', { max: 2000 });
  if (!partial || has('district')) out.district = str(b.district, 'district', { max: 100 });

  if (!partial || has('sport')) {
    if (typeof b.sport !== 'string' || !SPORT_CODES.includes(b.sport)) {
      throw new ApiError(400, 'validation_error', `sport: одно из ${SPORT_CODES.join(', ')}`);
    }
    out.sport = b.sport;
  }
  if (!partial || has('pricePerHour')) {
    const price = Number(b.pricePerHour);
    if (b.pricePerHour === '' || b.pricePerHour === null || !Number.isFinite(price) || price < 0 || price > MAX_PRICE) {
      throw new ApiError(400, 'validation_error', `pricePerHour: число от 0 до ${MAX_PRICE}`);
    }
    out.pricePerHour = Math.round(price * 100) / 100;
  }
  if (!partial || has('latitude') || has('longitude')) {
    Object.assign(out, parseCoords(b.latitude, b.longitude));
  }
  if (!partial || has('isIndoor')) {
    if (b.isIndoor !== undefined && b.isIndoor !== null && typeof b.isIndoor !== 'boolean') {
      throw new ApiError(400, 'validation_error', 'isIndoor: true, false или null');
    }
    out.isIndoor = b.isIndoor === undefined ? null : b.isIndoor;
  }
  if (!partial || has('formats')) {
    if (b.formats === undefined || b.formats === null) {
      out.formats = null;
    } else {
      if (!Array.isArray(b.formats) || b.formats.some((f) => !FIELD_FORMATS.includes(f))) {
        throw new ApiError(400, 'validation_error', `formats: массив из ${FIELD_FORMATS.join(', ')}`);
      }
      out.formats = [...new Set(b.formats)];
    }
  }
  if (!partial || has('area')) out.area = str(b.area, 'area', { max: 60 });
  return out;
}

function fieldsRouter(pool, jwtSecret) {
  const router = express.Router();
  const auth = requireAuth(jwtSecret);

  // Только владелец или администратор может добавлять и менять поля
  const requireOwner = (req, _res, next) => {
    if (req.user.role !== 'owner' && req.user.role !== 'admin') {
      return next(new ApiError(403, 'forbidden', 'Добавлять поля могут только владельцы площадок'));
    }
    return next();
  };

  // GET /api/fields?sport=football&district=...&q=...
  // Только активные поля. Все фильтры необязательные.
  router.get('/', async (req, res) => {
    const { sport, district, q } = req.query;
    const where = ['is_active'];
    const params = [];

    if (sport !== undefined) {
      if (typeof sport !== 'string' || !SPORT_LABELS[sport]) {
        throw new ApiError(400, 'validation_error', `sport: одно из ${Object.keys(SPORT_LABELS).join(', ')}`);
      }
      params.push(sport);
      where.push(`sport = $${params.length}`);
    }
    if (typeof district === 'string' && district) {
      params.push(district);
      where.push(`district = $${params.length}`);
    }
    if (typeof q === 'string' && q.trim()) {
      // Экранируем % _ \ чтобы поиск был по буквальному тексту
      params.push(`%${q.trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(name ILIKE $${params.length} OR address ILIKE $${params.length})`);
    }

    const { rows } = await pool.query(
      `SELECT id, name, sport, district, address, price_per_hour, photo_url, latitude, longitude,
              is_indoor, formats, area
         FROM fields
        WHERE ${where.join(' AND ')}
        ORDER BY name, id`,
      params,
    );
    res.json({ fields: rows.map(toField) });
  });

  // GET /api/fields/:id
  router.get('/:id', async (req, res) => {
    const id = parseId(req.params.id);
    const { rows: [f] } = await pool.query(
      `SELECT id, owner_id, name, description, sport, district, address, price_per_hour,
              photo_url, latitude, longitude, is_indoor, formats, area
         FROM fields
        WHERE id = $1 AND is_active`,
      [id],
    );
    if (!f) throw new ApiError(404, 'field_not_found', 'Поле не найдено');
    res.json({ field: { ...toField(f), description: f.description, ownerId: Number(f.owner_id) } });
  });

  // GET /api/fields/:id/slots?date=YYYY-MM-DD
  // Свободные слоты поля. Без date отдаёт все будущие свободные.
  // Дата считается по местному времени (APP_TZ, по умолчанию Asia/Bishkek).
  router.get('/:id/slots', async (req, res) => {
    const id = parseId(req.params.id);
    const date = req.query.date === undefined ? null : parseDate(String(req.query.date));

    const { rows: [f] } = await pool.query(
      'SELECT 1 FROM fields WHERE id = $1 AND is_active',
      [id],
    );
    if (!f) throw new ApiError(404, 'field_not_found', 'Поле не найдено');

    const { rows } = await pool.query(
      `SELECT slot_id, start_time, end_time, price,
              to_char(start_time AT TIME ZONE $2, 'HH24:MI') AS time,
              to_char(end_time AT TIME ZONE $2, 'HH24:MI') AS time_end,
              to_char(start_time AT TIME ZONE $2, 'YYYY-MM-DD') AS local_date
         FROM available_slots
        WHERE field_id = $1
          AND ($3::date IS NULL OR (start_time AT TIME ZONE $2)::date = $3::date)
        ORDER BY start_time
        LIMIT 500`,
      [id, TZ, date],
    );

    res.json({
      slots: rows.map((r) => ({
        id: r.slot_id,
        date: r.local_date,
        time: r.time, // «18:00» по местному времени
        timeEnd: r.time_end, // «19:00»
        startTime: r.start_time,
        endTime: r.end_time,
        price: Number(r.price),
      })),
    });
  });

  // POST /api/fields  (owner/admin)
  // Создаёт поле и часовые слоты 08:00-22:00 на SLOT_DAYS дней вперёд (по местному времени).
  router.post('/', auth, requireOwner, async (req, res) => {
    const f = parseFieldBody(req.body);
    const created = await withTransaction(pool, async (client) => {
      const { rows: [row] } = await client.query(
        `INSERT INTO fields (owner_id, name, description, sport, district, address,
                             latitude, longitude, price_per_hour, is_indoor, formats, area)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, owner_id, name, description, sport, district, address,
                   price_per_hour, photo_url, latitude, longitude, is_indoor, formats, area`,
        [req.user.id, f.name, f.description, f.sport, f.district, f.address,
         f.latitude, f.longitude, f.pricePerHour, f.isIndoor, f.formats, f.area],
      );
      await client.query(
        `INSERT INTO slots (field_id, start_time, end_time, price)
         SELECT $1, s.start_ts, s.start_ts + interval '1 hour', $2
           FROM (
             SELECT (((now() AT TIME ZONE $3)::date + d) + make_interval(hours => h)) AT TIME ZONE $3 AS start_ts
               FROM generate_series(0, $4::int - 1) AS d
              CROSS JOIN generate_series(8, 21) AS h
           ) s
          WHERE s.start_ts > now()`,
        [row.id, f.pricePerHour, TZ, SLOT_DAYS],
      );
      return row;
    });
    res.status(201).json({ field: { ...toField(created), description: created.description, ownerId: Number(created.owner_id) } });
  });

  // PUT /api/fields/:id  (владелец поля или admin). Меняются только переданные поля.
  // Цена поля влияет на новые слоты; уже созданные слоты сохраняют свою цену.
  router.put('/:id', auth, requireOwner, async (req, res) => {
    const id = parseId(req.params.id);
    const f = parseFieldBody(req.body, { partial: true });
    if (Object.keys(f).length === 0) throw new ApiError(400, 'validation_error', 'Нет полей для изменения');

    const { rows: [cur] } = await pool.query('SELECT owner_id FROM fields WHERE id = $1 AND is_active', [id]);
    if (!cur) throw new ApiError(404, 'field_not_found', 'Поле не найдено');
    if (req.user.role !== 'admin' && Number(cur.owner_id) !== req.user.id) {
      throw new ApiError(403, 'forbidden', 'Это поле принадлежит другому владельцу');
    }

    const columns = {
      name: 'name', address: 'address', description: 'description', district: 'district',
      sport: 'sport', pricePerHour: 'price_per_hour', latitude: 'latitude', longitude: 'longitude',
      isIndoor: 'is_indoor', formats: 'formats', area: 'area',
    };
    const sets = [];
    const params = [];
    for (const [key, col] of Object.entries(columns)) {
      if (Object.prototype.hasOwnProperty.call(f, key)) {
        params.push(f[key]);
        sets.push(`${col} = $${params.length}`);
      }
    }
    params.push(id);
    const { rows: [row] } = await pool.query(
      `UPDATE fields SET ${sets.join(', ')} WHERE id = $${params.length}
       RETURNING id, owner_id, name, description, sport, district, address,
                 price_per_hour, photo_url, latitude, longitude, is_indoor, formats, area`,
      params,
    );
    res.json({ field: { ...toField(row), description: row.description, ownerId: Number(row.owner_id) } });
  });

  return router;
}

module.exports = { fieldsRouter, toField };
