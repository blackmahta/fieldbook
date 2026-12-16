import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { createBooking, getField, getSlots } from '../api/api.js';
import { SkeletonSlots } from '../components/Skeleton.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDay, formatPrice, shortDay, toDateKey } from '../utils/format.js';
import { MAX_SLOTS, buildQuote, formatHours, formatLine, toggleSlot } from '../utils/pricing.js';

const DAYS_AHEAD = 7;

export default function BookingPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, expire } = useAuth();
  const [params] = useSearchParams();
  // Ссылка из AI-поиска: ?date=YYYY-MM-DD&slot=<id слота> сразу открывает нужный день и выбирает слот
  const preselect = useRef(params.get('slot'));

  const [days] = useState(() => {
    const now = new Date();
    return Array.from({ length: DAYS_AHEAD }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      return { key: toDateKey(d), date: d, ...shortDay(d) };
    });
  });

  const [field, setField] = useState(null);
  const [dateKey, setDateKey] = useState(() => {
    const wanted = params.get('date');
    return days.some((d) => d.key === wanted) ? wanted : days[0].key;
  });
  const [slots, setSlots] = useState(null); // null = загружаем
  const [selected, setSelected] = useState([]); // выбранные слоты подряд
  const [limitHit, setLimitHit] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [openTeam, setOpenTeam] = useState(false); // после брони сразу открыть набор игроков

  useEffect(() => {
    getField(id).then(setField).catch(() => setField(null));
  }, [id]);

  const loadSlots = useCallback(() => {
    getSlots(id, dateKey)
      .then((list) => {
        setSlots(list);
        setError('');
        const wanted = preselect.current;
        preselect.current = null;
        const slot = wanted && list.find((s) => String(s.id) === wanted);
        if (slot) setSelected([slot]);
      })
      .catch((err) => setError(err.message));
  }, [id, dateKey]);

  useEffect(() => {
    setSelected([]);
    setLimitHit(false);
    setSlots(null);
    loadSlots();
  }, [loadSlots]);

  const selectedDay = days.find((d) => d.key === dateKey);
  const quote = useMemo(() => buildQuote(selected), [selected]);
  // Подтвердить можно только выбранное время с ненулевой суммой
  const canConfirm = Boolean(quote) && quote.total > 0;

  function handleSlot(slot) {
    const next = toggleSlot(selected, slot);
    setLimitHit(next === selected && !selected.some((s) => s.id === slot.id));
    setSelected(next);
  }

  async function handleConfirm() {
    // Без входа бронь невозможна: отправляем на вход и возвращаем сюда
    if (!user) {
      navigate('/login', { state: { from: location.pathname } });
      return;
    }

    if (!canConfirm) return;
    setError('');
    setBusy(true);
    try {
      const { bookings, totalPrice } = await createBooking(quote.slots.map((s) => s.id));
      if (openTeam) {
        // Бронь уже создана; остаётся заполнить данные набора на следующей странице
        navigate(`/games/new?b=${bookings.map((b) => b.id).join(',')}&booked=1`);
        return;
      }
      navigate('/booking/success', {
        state: {
          bookingId: bookings[0].id,
          bookingIds: bookings.map((b) => b.id),
          fieldName: field?.name,
          fieldAddress: field?.address,
          day: formatDay(selectedDay.date),
          range: `${quote.from} – ${quote.to}`,
          hours: quote.hours,
          lines: quote.lines,
          price: totalPrice,
        },
      });
    } catch (err) {
      if (err.status === 401) {
        expire();
        navigate('/login', { state: { from: location.pathname } });
        return;
      }
      setError(err.message);
      setSelected([]);
      loadSlots(); // слот могли занять: обновляем список
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h1 className="page-title">Выберите время</h1>
      {field && <p className="muted small">{field.name} · {field.address}</p>}

      <div className="booking">
        <div>
          <h3 className="booking__label">Дата</h3>
          <div className="chips">
            {days.map((d) => (
              <button key={d.key} className={d.key === dateKey ? 'chip chip--active' : 'chip'}
                onClick={() => setDateKey(d.key)}>
                {d.dow} {d.day}
              </button>
            ))}
          </div>

          <h3 className="booking__label">Свободное время</h3>
          <p className="muted small">Нажмите на слот. Чтобы забронировать дольше, добавьте соседние слоты (до {MAX_SLOTS} ч подряд).</p>
          {limitHit && <p className="error">Можно выбрать не более {MAX_SLOTS} ч подряд.</p>}
          {error && <p className="error">{error}</p>}
          {slots === null && !error && <SkeletonSlots />}
          {slots?.length === 0 && <p className="muted">На эту дату свободных слотов нет. Попробуйте другой день.</p>}
          <div className="slots">
            {slots?.map((slot) => (
              <button key={slot.id}
                className={selected.some((s) => s.id === slot.id) ? 'slot slot--active' : 'slot'}
                aria-pressed={selected.some((s) => s.id === slot.id)}
                onClick={() => handleSlot(slot)}>
                {slot.time} – {slot.timeEnd}
              </button>
            ))}
          </div>
        </div>

        <aside className="panel">
          <h3 className="panel__title">Ваш выбор</h3>
          {quote ? (
            <>
              <p className="muted small panel__lines">
                {field?.name}<br />
                {formatDay(selectedDay.date)}
              </p>
              <dl className="breakdown">
                <dt>Время</dt><dd>{quote.from} – {quote.to}</dd>
                <dt>Длительность</dt><dd>{formatHours(quote.hours)}</dd>
                {quote.single && (<><dt>Ставка</dt><dd>{formatPrice(quote.lines[0].rate)} / час</dd></>)}
              </dl>
              {!quote.single && (
                <ul className="breakdown__lines" aria-label="Расчёт по тарифам">
                  {quote.lines.map((l) => (
                    <li key={`${l.from}-${l.to}`}>
                      <span>{l.from} – {l.to}</span>
                      <span className="muted">{formatLine(l)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="panel__total"><span className="muted small">Итого</span><b>{formatPrice(quote.total)}</b></div>
              {quote.total <= 0 && <p className="error">Итоговая сумма равна 0, бронирование недоступно.</p>}
            </>
          ) : (
            <p className="muted small">Выберите свободный слот.</p>
          )}
          <label className="check">
            <input type="checkbox" checked={openTeam} onChange={(e) => setOpenTeam(e.target.checked)} />
            Открыть набор игроков
          </label>
          {openTeam && <p className="muted small">После брони вы укажете формат, уровень и контакт, а другие игроки смогут присоединиться.</p>}
          <button className="btn btn--block" disabled={!canConfirm || busy} onClick={handleConfirm}>
            {user ? 'Забронировать' : 'Войти и забронировать'}
          </button>
        </aside>
      </div>
    </section>
  );
}
