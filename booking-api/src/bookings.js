const express = require('express');
const { withTransaction } = require('./db');
const { ApiError } = require('./errors');

// Строка БД -> объект для клиента. Цена хранится как NUMERIC (строка в драйвере),
// для фронтенда отдаём числом.
const toBooking = (r) => ({
  id: r.id,
  userId: r.user_id,
  slotId: r.slot_id,
  status: r.status,
  totalPrice: Number(r.total_price),
  createdAt: r.created_at,
  cancelledAt: r.cancelled_at,
});

// Верхняя граница, чтобы один запрос не блокировал слишком много строк
const MAX_SLOTS_PER_BOOKING = 8;

function parseId(value, name) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new ApiError(400, 'validation_error', `${name} должен быть положительным целым числом`);
  }
  return n;
}

function bookingsRouter(pool) {
  const router = express.Router();

  // ---------------------------------------------------------------
  // POST /api/bookings   { "slotId": 123 }  или  { "slotIds": [123, 124, 125] }
  // Создаёт бронь на слот или на несколько слотов подряд одного поля.
  // Каждому слоту соответствует своя запись в bookings (так устроена схема),
  // а всё вместе происходит в ОДНОЙ транзакции: либо забронированы все слоты, либо ни один.
  //  1) строки слотов блокируются (FOR UPDATE, в порядке id, чтобы не было взаимоблокировок);
  //  2) проверяем, что слоты существуют, не закрыты, не в прошлом, у них нет
  //     подтверждённой брони, они одного поля и идут подряд без пропусков;
  //  3) вставляем брони. Если всё же проскочила гонка, срабатывает
  //     уникальный индекс bookings_one_active_per_slot_uq (см. errorHandler).
  // Итоговая сумма считается на сервере из цен слотов; цена с клиента не принимается.
  // Ответ: { booking (первая), bookings: [...], totalPrice }
  // ---------------------------------------------------------------
  router.post('/', async (req, res) => {
    const body = req.body || {};
    let slotIds;
    if (body.slotIds !== undefined) {
      if (!Array.isArray(body.slotIds) || body.slotIds.length === 0) {
        throw new ApiError(400, 'validation_error', 'slotIds: непустой массив id слотов');
      }
      if (body.slotIds.length > MAX_SLOTS_PER_BOOKING) {
        throw new ApiError(400, 'validation_error', `Можно забронировать не более ${MAX_SLOTS_PER_BOOKING} слотов за раз`);
      }
      slotIds = body.slotIds.map((v) => parseId(v, 'slotIds[]'));
      if (new Set(slotIds).size !== slotIds.length) {
        throw new ApiError(400, 'validation_error', 'slotIds: id слотов не должны повторяться');
      }
    } else {
      slotIds = [parseId(body.slotId, 'slotId')];
    }

    const created = await withTransaction(pool, async (db) => {
      const { rows: slots } = await db.query(
        `SELECT s.id, s.field_id, s.price, s.is_blocked, s.start_time, s.end_time,
                f.is_active, (s.start_time <= now()) AS in_past
           FROM slots s
           JOIN fields f ON f.id = s.field_id
          WHERE s.id = ANY($1::bigint[])
          ORDER BY s.id
          FOR UPDATE OF s`,
        [slotIds],
      );

      if (slots.length !== slotIds.length) throw new ApiError(404, 'slot_not_found', 'Слот не найден');
      for (const slot of slots) {
        if (slot.is_blocked || !slot.is_active) {
          throw new ApiError(409, 'slot_unavailable', 'Этот слот недоступен для бронирования');
        }
        if (slot.in_past) {
          throw new ApiError(409, 'slot_in_past', 'Нельзя забронировать слот, который уже начался');
        }
      }

      // Несколько слотов: одно поле и непрерывный интервал времени
      const ordered = [...slots].sort((a, b) => a.start_time - b.start_time);
      if (ordered.some((s) => s.field_id !== ordered[0].field_id)) {
        throw new ApiError(400, 'validation_error', 'Все слоты должны быть одного поля');
      }
      for (let i = 1; i < ordered.length; i += 1) {
        if (ordered[i].start_time.getTime() !== ordered[i - 1].end_time.getTime()) {
          throw new ApiError(400, 'slots_not_consecutive', 'Выберите слоты подряд, без пропусков');
        }
      }

      const { rowCount: taken } = await db.query(
        `SELECT 1 FROM bookings WHERE slot_id = ANY($1::bigint[]) AND status = 'confirmed'`,
        [slotIds],
      );
      if (taken) throw new ApiError(409, 'slot_taken', 'Этот слот уже забронирован');

      // Цена каждого слота фиксируется на момент брони: дальнейшие изменения цены её не меняют.
      const rows = [];
      for (const slot of ordered) {
        const { rows: [row] } = await db.query(
          `INSERT INTO bookings (user_id, slot_id, total_price)
           VALUES ($1, $2, $3)
           RETURNING *`,
          [req.user.id, slot.id, slot.price],
        );
        rows.push(row);
      }
      return rows;
    });

    const bookings = created.map(toBooking);
    const totalPrice = Math.round(bookings.reduce((sum, b) => sum + b.totalPrice, 0) * 100) / 100;
    res.status(201).json({ booking: bookings[0], bookings, totalPrice });
  });

  // ---------------------------------------------------------------
  // POST /api/bookings/:id/cancel
  // Отменяет бронь (статус cancelled, слот снова становится свободным).
  // Отменить может: автор брони, владелец поля или админ.
  // Чужую бронь без прав не раскрываем: отвечаем 404, как будто её нет.
  // Начавшийся слот отменить нельзя (кроме админа).
  // ---------------------------------------------------------------
  router.post('/:id/cancel', async (req, res) => {
    const bookingId = parseId(req.params.id, 'id');
    const { id: userId, role } = req.user;

    const booking = await withTransaction(pool, async (db) => {
      const { rows: [b] } = await db.query(
        `SELECT b.id, b.user_id, b.status, f.owner_id,
                (s.start_time <= now()) AS started
           FROM bookings b
           JOIN slots  s ON s.id = b.slot_id
           JOIN fields f ON f.id = s.field_id
          WHERE b.id = $1
          FOR UPDATE OF b`,
        [bookingId],
      );

      const allowed = b && (b.user_id === userId || b.owner_id === userId || role === 'admin');
      if (!allowed) throw new ApiError(404, 'booking_not_found', 'Бронь не найдена');

      if (b.status === 'cancelled') {
        throw new ApiError(409, 'already_cancelled', 'Бронь уже отменена');
      }
      if (b.started && role !== 'admin') {
        throw new ApiError(409, 'too_late', 'Слот уже начался, отменить бронь нельзя');
      }

      const { rows: [cancelled] } = await db.query(
        `UPDATE bookings
            SET status = 'cancelled', cancelled_at = now()
          WHERE id = $1
          RETURNING *`,
        [bookingId],
      );
      // Бронь отменена: открытый сбор на неё теряет смысл. Закрываем его, участники увидят «Игра отменена».
      await db.query(
        `WITH linked AS (SELECT game_id FROM game_bookings WHERE booking_id = $1),
              closed AS (UPDATE games SET status = 'cancelled', cancelled_at = now()
                          WHERE id IN (SELECT game_id FROM linked) AND status = 'open')
         DELETE FROM game_bookings WHERE game_id IN (SELECT game_id FROM linked)`,
        [bookingId],
      );
      return cancelled;
    });

    res.json({ booking: toBooking(booking) });
  });

  // ---------------------------------------------------------------
  // GET /api/bookings/my
  // Бронирования текущего пользователя (для личного кабинета).
  // ---------------------------------------------------------------
  router.get('/my', async (req, res) => {
    const { rows } = await pool.query(
      `SELECT b.*, s.start_time, s.end_time,
              f.id AS field_id, f.name AS field_name, f.address AS field_address,
              gb.game_id
         FROM bookings b
         JOIN slots  s ON s.id = b.slot_id
         JOIN fields f ON f.id = s.field_id
         LEFT JOIN game_bookings gb ON gb.booking_id = b.id
        WHERE b.user_id = $1
        ORDER BY s.start_time DESC
        LIMIT 100`,
      [req.user.id],
    );

    res.json({
      bookings: rows.map((r) => ({
        ...toBooking(r),
        gameId: r.game_id === null ? null : Number(r.game_id), // открыт ли набор игроков на эту бронь
        startTime: r.start_time,
        endTime: r.end_time,
        field: { id: r.field_id, name: r.field_name, address: r.field_address },
      })),
    });
  });

  return router;
}

module.exports = { bookingsRouter };
