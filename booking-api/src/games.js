const express = require('express');
const { ApiError } = require('./errors');
const { requireAuth } = require('./auth');
const { withTransaction } = require('./db');

const TZ = process.env.APP_TZ || 'Asia/Bishkek';

const FORMATS = [5, 6, 7, 8];
const LEVELS = { beginner: 'Новички', amateur: 'Любители', advanced: 'Уверенный' };
const CONTACT_TYPES = ['telegram', 'whatsapp', 'phone'];
const MAX_COMMENT = 300;

// ---------- проверка входных данных ----------

function parseId(value, name = 'id') {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new ApiError(400, 'validation_error', `${name} должен быть положительным целым числом`);
  }
  return n;
}

function parseInt01(value, name, min, max) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ApiError(400, 'validation_error', `${name}: целое число от ${min} до ${max}`);
  }
  return n;
}

// Контакт приводим к единому виду и проверяем: чтобы в поле нельзя было подсунуть произвольную ссылку.
//   telegram: имя пользователя 5-32 символа (латиница, цифры, _), «@» и t.me/ можно ввести, мы уберём
//   whatsapp, phone: номер 9-15 цифр, храним как +цифры
function normalizeContact(type, raw) {
  if (!CONTACT_TYPES.includes(type)) {
    throw new ApiError(400, 'validation_error', 'contactType: telegram, whatsapp или phone');
  }
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (type === 'telegram') {
    const name = text.replace(/^(https?:\/\/)?(t\.me\/|telegram\.me\/)/i, '').replace(/^@/, '');
    if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(name)) {
      throw new ApiError(400, 'validation_error', 'Telegram: имя пользователя 5-32 символа, латиница, цифры и «_», например @ivan_bishkek');
    }
    return name;
  }
  const digits = text.replace(/[\s()-]/g, '').replace(/^\+/, '');
  if (!/^\d{9,15}$/.test(digits)) {
    throw new ApiError(400, 'validation_error', 'Телефон: 9-15 цифр, например +996 555 123 456');
  }
  return `+${digits}`;
}

function contactUrl(type, value) {
  if (type === 'telegram') return `https://t.me/${value}`;
  if (type === 'whatsapp') return `https://wa.me/${value.replace(/^\+/, '')}`;
  return `tel:${value}`;
}

// «Иван Петров» -> «Иван П.»: полное имя чужим людям не показываем
function shortName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/);
  if (parts.length < 2) return parts[0] || 'Игрок';
  return `${parts[0]} ${parts[1][0]}.`;
}

// ---------- чтение сборов ----------

// $1 всегда id смотрящего (0 = гость). Дальше подставляются параметры конкретного запроса.
const SELECT_GAMES = `
  SELECT g.*, f.name AS field_name, f.address AS field_address, f.district AS field_district,
         f.latitude, f.longitude, f.sport AS field_sport, f.price_per_hour AS field_price, u.full_name AS organizer_name,
         (SELECT count(*)::int FROM game_players gp WHERE gp.game_id = g.id) AS joined,
         EXISTS (SELECT 1 FROM game_players gp WHERE gp.game_id = g.id AND gp.user_id = $1) AS is_joined,
         (g.starts_at <= now()) AS started,
         (g.ends_at   <= now()) AS ended
    FROM games g
    JOIN fields f ON f.id = g.field_id
    JOIN users  u ON u.id = g.organizer_id`;

// Статус для интерфейса: cancelled | finished | started | full | open
function gameStatus(r, spotsLeft) {
  if (r.status === 'cancelled') return 'cancelled';
  if (r.ended) return 'finished';
  if (r.started) return 'started';
  if (spotsLeft <= 0) return 'full';
  return 'open';
}

function toGame(r, viewer) {
  const isOrganizer = viewer.id === Number(r.organizer_id);
  const isJoined = Boolean(r.is_joined);
  const spotsLeft = r.players_total - r.players_have - r.joined;
  const status = gameStatus(r, spotsLeft);
  const seesContact = isOrganizer || isJoined || viewer.role === 'admin';
  const total = Number(r.total_price);

  return {
    id: Number(r.id),
    field: {
      id: Number(r.field_id),
      name: r.field_name,
      address: r.field_address,
      district: r.field_district,
      sportCode: r.field_sport,
      pricePerHour: Number(r.field_price),
      latitude: r.latitude === null ? null : Number(r.latitude),
      longitude: r.longitude === null ? null : Number(r.longitude),
    },
    organizer: { id: Number(r.organizer_id), name: shortName(r.organizer_name) },
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    format: r.format,
    formatLabel: `${r.format}×${r.format}`,
    level: r.level,
    levelLabel: LEVELS[r.level],
    comment: r.comment,
    playersTotal: r.players_total,
    playersCount: r.players_have + r.joined, // сколько уже собралось
    spotsLeft: Math.max(spotsLeft, 0),
    status,
    totalPrice: total,
    // Ориентировочная доля: общая стоимость / число игроков, округляем вверх до целого сома
    pricePerPlayer: Math.ceil(total / r.players_total),
    isOrganizer,
    isJoined,
    canJoin: status === 'open' && !isOrganizer && !isJoined,
    // Контакт видят только организатор и участники: телефоны не должны быть открыты всем подряд
    contact: seesContact
      ? { type: r.contact_type, value: r.contact_value, url: contactUrl(r.contact_type, r.contact_value) }
      : null,
  };
}

// Вход необязателен: гость видит список, но не видит контакты и свои «записан/организатор».
function optionalAuth(jwtSecret) {
  const check = requireAuth(jwtSecret);
  return (req, res, next) => {
    if (!req.get('authorization')) return next();
    return check(req, res, (err) => {
      if (err) req.user = undefined; // недействительный токен = гость
      next();
    });
  };
}

const viewerOf = (req) => ({ id: req.user ? req.user.id : 0, role: req.user ? req.user.role : null });

function gamesRouter(pool, jwtSecret) {
  const router = express.Router();
  const auth = requireAuth(jwtSecret);
  const optional = optionalAuth(jwtSecret);

  // Участники с рейтингом: организатор первым, затем записавшиеся.
  // Оценить можно только после окончания игры, только участника той же игры и только один раз.
  async function loadParticipants(db, game, players, viewer) {
    const people = [
      { id: game.organizer.id, name: game.organizer.name, isOrganizer: true },
      ...players.map((p) => ({ id: Number(p.id), name: shortName(p.full_name), isOrganizer: false })),
    ];
    const ids = people.map((p) => p.id);
    const { rows: stats } = await db.query(
      `SELECT ratee_id, round(avg(stars)::numeric, 1) AS avg, count(*)::int AS cnt
         FROM player_ratings WHERE ratee_id = ANY($1::bigint[]) GROUP BY ratee_id`,
      [ids],
    );
    const { rows: mine } = await db.query(
      'SELECT ratee_id, stars FROM player_ratings WHERE game_id = $1 AND rater_id = $2',
      [game.id, viewer.id],
    );
    const statOf = new Map(stats.map((r) => [Number(r.ratee_id), r]));
    const myOf = new Map(mine.map((r) => [Number(r.ratee_id), r.stars]));
    const viewerIn = ids.includes(viewer.id);
    return people.map((p) => {
      const s = statOf.get(p.id);
      const myStars = myOf.get(p.id) ?? null;
      return {
        ...p,
        isMe: p.id === viewer.id,
        ratingAvg: s ? Number(s.avg) : null,
        ratingCount: s ? s.cnt : 0,
        myStars,
        canRate: game.status === 'finished' && viewerIn && p.id !== viewer.id && myStars === null,
      };
    });
  }

  async function loadOne(db, id, viewer, { withPlayers = false } = {}) {
    const { rows: [r] } = await db.query(`${SELECT_GAMES} WHERE g.id = $2`, [viewer.id, id]);
    if (!r) return null;
    const game = toGame(r, viewer);
    if (withPlayers) {
      const { rows } = await db.query(
        `SELECT u.id, u.full_name FROM game_players gp JOIN users u ON u.id = gp.user_id
          WHERE gp.game_id = $1 ORDER BY gp.joined_at, u.id`,
        [id],
      );
      game.players = rows.map((p) => shortName(p.full_name));
      game.participants = await loadParticipants(db, game, rows, viewer);
    }
    return game;
  }

  // ---------------------------------------------------------------
  // GET /api/games?format=5&level=amateur&date=2026-12-20&fieldId=3&onlyFree=1
  // Предстоящие открытые сборы (и уже собранные: у них свои статус и подпись), по времени начала.
  // Отменённые и начавшиеся не показываем.
  // ---------------------------------------------------------------
  router.get('/', optional, async (req, res) => {
    const viewer = viewerOf(req);
    const where = [`g.status = 'open'`, 'g.starts_at > now()'];
    const params = [viewer.id];
    const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };

    const { format, level, date, fieldId, onlyFree } = req.query;
    if (format !== undefined) add('g.format = ?', parseInt01(format, 'format', 5, 8));
    if (level !== undefined) {
      if (!LEVELS[level]) throw new ApiError(400, 'validation_error', 'level: beginner, amateur или advanced');
      add('g.level = ?::game_level', level);
    }
    if (date !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00Z`).getTime())) {
        throw new ApiError(400, 'validation_error', 'date должна быть в формате YYYY-MM-DD');
      }
      params.push(TZ);
      add(`(g.starts_at AT TIME ZONE $${params.length})::date = ?::date`, date);
    }
    if (fieldId !== undefined) add('g.field_id = ?', parseId(fieldId, 'fieldId'));
    if (onlyFree === '1' || onlyFree === 'true') {
      where.push('g.players_total - g.players_have - (SELECT count(*) FROM game_players gp WHERE gp.game_id = g.id) > 0');
    }

    const { rows } = await pool.query(
      `${SELECT_GAMES} WHERE ${where.join(' AND ')} ORDER BY g.starts_at, g.id LIMIT 100`,
      params,
    );
    res.json({ games: rows.map((r) => toGame(r, viewer)) });
  });

  // ---------------------------------------------------------------
  // GET /api/games/mine: сборы, которые я организую, и игры, куда я записан (включая прошедшие)
  // ---------------------------------------------------------------
  router.get('/mine', auth, async (req, res) => {
    const viewer = viewerOf(req);
    const { rows } = await pool.query(
      `${SELECT_GAMES}
        WHERE g.organizer_id = $1
           OR EXISTS (SELECT 1 FROM game_players gp WHERE gp.game_id = g.id AND gp.user_id = $1)
        ORDER BY g.starts_at DESC, g.id DESC LIMIT 100`,
      [viewer.id],
    );
    res.json({ games: rows.map((r) => toGame(r, viewer)) });
  });

  // ---------------------------------------------------------------
  // GET /api/games/:id: детали и список участников
  // ---------------------------------------------------------------
  router.get('/:id', optional, async (req, res) => {
    const viewer = viewerOf(req);
    const game = await loadOne(pool, parseId(req.params.id), viewer, { withPlayers: true });
    if (!game) throw new ApiError(404, 'game_not_found', 'Игра не найдена');
    res.json({ game });
  });

  // ---------------------------------------------------------------
  // POST /api/games
  // { bookingIds: [..], format: 5, playersHave: 6, level: "amateur", comment?, contactType, contactValue }
  // Сбор создаётся только на СВОЮ подтверждённую бронь в будущем: так поле реально занято.
  // Время и стоимость берутся из броней на сервере, с клиента не принимаются.
  // ---------------------------------------------------------------
  router.post('/', auth, async (req, res) => {
    const body = req.body || {};

    const rawIds = body.bookingIds !== undefined ? body.bookingIds : [body.bookingId];
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > 8) {
      throw new ApiError(400, 'validation_error', 'bookingIds: от 1 до 8 id броней');
    }
    const bookingIds = rawIds.map((v) => parseId(v, 'bookingIds[]'));
    if (new Set(bookingIds).size !== bookingIds.length) {
      throw new ApiError(400, 'validation_error', 'bookingIds: id не должны повторяться');
    }

    const format = parseInt01(body.format, 'format', 5, 8);
    if (!FORMATS.includes(format)) throw new ApiError(400, 'validation_error', 'format: 5, 6, 7 или 8 (5×5 ... 8×8)');
    const playersTotal = format * 2;
    const playersHave = parseInt01(body.playersHave, 'playersHave', 1, playersTotal - 1);
    if (!LEVELS[body.level]) throw new ApiError(400, 'validation_error', 'level: beginner, amateur или advanced');

    let comment = null;
    if (body.comment !== undefined && body.comment !== null) {
      if (typeof body.comment !== 'string') throw new ApiError(400, 'validation_error', 'comment должен быть строкой');
      // убираем управляющие символы и лишние пробелы, длину ограничиваем
      comment = body.comment.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
      if (comment.length > MAX_COMMENT) throw new ApiError(400, 'validation_error', `comment: не более ${MAX_COMMENT} символов`);
      if (comment === '') comment = null;
    }
    const contactValue = normalizeContact(body.contactType, body.contactValue);

    const gameId = await withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `SELECT b.id, b.user_id, b.status, b.total_price, s.field_id, s.start_time, s.end_time,
                (s.start_time <= now()) AS started
           FROM bookings b JOIN slots s ON s.id = b.slot_id
          WHERE b.id = ANY($1::bigint[])
          ORDER BY b.id
          FOR UPDATE OF b`,
        [bookingIds],
      );
      // чужую или несуществующую бронь не раскрываем
      if (rows.length !== bookingIds.length || rows.some((b) => Number(b.user_id) !== req.user.id)) {
        throw new ApiError(404, 'booking_not_found', 'Бронь не найдена');
      }
      if (rows.some((b) => b.status !== 'confirmed')) {
        throw new ApiError(409, 'booking_cancelled', 'Одна из броней отменена');
      }
      if (rows.some((b) => b.started)) {
        throw new ApiError(409, 'game_started', 'Игра уже началась, собрать команду нельзя');
      }
      const ordered = [...rows].sort((a, b) => a.start_time - b.start_time);
      if (ordered.some((b) => b.field_id !== ordered[0].field_id)) {
        throw new ApiError(400, 'validation_error', 'Брони должны быть на одном поле');
      }
      for (let i = 1; i < ordered.length; i += 1) {
        if (ordered[i].start_time.getTime() !== ordered[i - 1].end_time.getTime()) {
          throw new ApiError(400, 'slots_not_consecutive', 'Брони должны идти подряд, без пропусков');
        }
      }
      const { rowCount: used } = await db.query(
        'SELECT 1 FROM game_bookings WHERE booking_id = ANY($1::bigint[])',
        [bookingIds],
      );
      if (used) throw new ApiError(409, 'game_exists', 'На эту бронь уже открыт набор игроков');

      const totalCents = ordered.reduce((sum, b) => sum + Math.round(Number(b.total_price) * 100), 0);
      const { rows: [game] } = await db.query(
        `INSERT INTO games (organizer_id, field_id, starts_at, ends_at, format, players_total, players_have,
                            level, comment, contact_type, contact_value, total_price)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [req.user.id, ordered[0].field_id, ordered[0].start_time, ordered[ordered.length - 1].end_time,
          format, playersTotal, playersHave, body.level, comment, body.contactType, contactValue, totalCents / 100],
      );
      for (const b of ordered) {
        await db.query('INSERT INTO game_bookings (game_id, booking_id) VALUES ($1, $2)', [game.id, b.id]);
      }
      return game.id;
    });

    const game = await loadOne(pool, Number(gameId), viewerOf(req), { withPlayers: true });
    res.status(201).json({ game });
  });

  // Общая часть записи/выхода/отмены: блокируем строку сбора, чтобы параллельные запросы шли по очереди
  async function lockGame(db, id) {
    const { rows: [g] } = await db.query(
      `SELECT g.id, g.organizer_id, g.status, g.players_total, g.players_have,
              (g.starts_at <= now()) AS started, (g.ends_at <= now()) AS ended,
              (SELECT count(*)::int FROM game_players gp WHERE gp.game_id = g.id) AS joined
         FROM games g WHERE g.id = $1 FOR UPDATE OF g`,
      [id],
    );
    if (!g) throw new ApiError(404, 'game_not_found', 'Игра не найдена');
    return g;
  }

  // ---------------------------------------------------------------
  // POST /api/games/:id/join: занять место. Свободных мест не осталось: 409 game_full.
  // ---------------------------------------------------------------
  router.post('/:id/join', auth, async (req, res) => {
    const id = parseId(req.params.id);
    await withTransaction(pool, async (db) => {
      const g = await lockGame(db, id);
      if (g.status === 'cancelled') throw new ApiError(409, 'game_cancelled', 'Организатор отменил игру');
      if (g.started) throw new ApiError(409, 'game_started', 'Игра уже началась');
      if (Number(g.organizer_id) === req.user.id) {
        throw new ApiError(409, 'organizer_cannot_join', 'Вы организатор этой игры, место за вами уже занято');
      }
      const { rowCount: already } = await db.query(
        'SELECT 1 FROM game_players WHERE game_id = $1 AND user_id = $2', [id, req.user.id],
      );
      if (already) throw new ApiError(409, 'already_joined', 'Вы уже записаны на эту игру');
      if (g.players_total - g.players_have - g.joined <= 0) {
        throw new ApiError(409, 'game_full', 'Команда уже собрана, свободных мест нет');
      }
      await db.query('INSERT INTO game_players (game_id, user_id) VALUES ($1, $2)', [id, req.user.id]);
    });
    res.json({ game: await loadOne(pool, id, viewerOf(req), { withPlayers: true }) });
  });

  // ---------------------------------------------------------------
  // DELETE /api/games/:id/join: освободить место (до начала игры)
  // ---------------------------------------------------------------
  router.delete('/:id/join', auth, async (req, res) => {
    const id = parseId(req.params.id);
    await withTransaction(pool, async (db) => {
      const g = await lockGame(db, id);
      if (g.started) throw new ApiError(409, 'game_started', 'Игра уже началась, выйти нельзя');
      const { rowCount } = await db.query(
        'DELETE FROM game_players WHERE game_id = $1 AND user_id = $2', [id, req.user.id],
      );
      if (!rowCount) throw new ApiError(404, 'not_joined', 'Вы не записаны на эту игру');
    });
    res.json({ game: await loadOne(pool, id, viewerOf(req), { withPlayers: true }) });
  });

  // ---------------------------------------------------------------
  // POST /api/games/:id/cancel: организатор (или админ) закрывает набор.
  // Бронь поля остаётся, её отменяют отдельно в «Моих бронях».
  // ---------------------------------------------------------------
  router.post('/:id/cancel', auth, async (req, res) => {
    const id = parseId(req.params.id);
    await withTransaction(pool, async (db) => {
      const g = await lockGame(db, id);
      if (Number(g.organizer_id) !== req.user.id && req.user.role !== 'admin') {
        throw new ApiError(404, 'game_not_found', 'Игра не найдена');
      }
      if (g.status === 'cancelled') throw new ApiError(409, 'already_cancelled', 'Игра уже отменена');
      if (g.ended) throw new ApiError(409, 'game_finished', 'Игра уже прошла');
      await db.query(`UPDATE games SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);
      await db.query('DELETE FROM game_bookings WHERE game_id = $1', [id]); // бронь можно использовать для нового сбора
    });
    res.json({ game: await loadOne(pool, id, viewerOf(req), { withPlayers: true }) });
  });

  // ---------------------------------------------------------------
  // POST /api/games/:id/ratings { userId, stars }
  // Оценка игрока после окончания игры. Оценивают друг друга только участники этой игры
  // (организатор и записавшиеся), себя оценить нельзя, повторно оценить того же игрока нельзя.
  // ---------------------------------------------------------------
  router.post('/:id/ratings', auth, async (req, res) => {
    const id = parseId(req.params.id);
    const body = req.body || {};
    const rateeId = parseId(body.userId, 'userId');
    const stars = parseInt01(body.stars, 'stars', 1, 5);
    if (rateeId === req.user.id) throw new ApiError(400, 'self_rating', 'Себя оценить нельзя');

    await withTransaction(pool, async (db) => {
      const g = await lockGame(db, id);
      const isMember = async (userId) => {
        if (Number(g.organizer_id) === userId) return true;
        const { rowCount } = await db.query('SELECT 1 FROM game_players WHERE game_id = $1 AND user_id = $2', [id, userId]);
        return rowCount > 0;
      };
      // не участнику игру не раскрываем
      if (!(await isMember(req.user.id))) throw new ApiError(404, 'game_not_found', 'Игра не найдена');
      if (g.status === 'cancelled') throw new ApiError(409, 'game_cancelled', 'Игра была отменена');
      if (!g.ended) throw new ApiError(409, 'game_not_finished', 'Оценить игроков можно после окончания игры');
      if (!(await isMember(rateeId))) throw new ApiError(404, 'player_not_found', 'Этот игрок не участвовал в игре');
      const { rowCount } = await db.query(
        `INSERT INTO player_ratings (game_id, rater_id, ratee_id, stars) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [id, req.user.id, rateeId, stars],
      );
      if (!rowCount) throw new ApiError(409, 'already_rated', 'Вы уже оценили этого игрока');
    });
    res.status(201).json({ game: await loadOne(pool, id, viewerOf(req), { withPlayers: true }) });
  });

  return router;
}

module.exports = { gamesRouter, normalizeContact, shortName, SELECT_GAMES, toGame };
