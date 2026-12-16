import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { createGame, getMyBookings } from '../api/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDay, formatPrice } from '../utils/format.js';
import { CONTACTS, FORMATS, LEVELS, groupRuns, placesWord, sharePerPlayer } from '../utils/games.js';
import { formatHours } from '../utils/pricing.js';

const timeOf = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const hoursOf = (run) => (new Date(run.endTime) - new Date(run.startTime)) / 3600000;

// «Собрать команду»: набор игроков на уже забронированное поле.
// /games/new?b=<id брони>: бронь выбрана (соседние часы подряд добавляются сами); без параметра выбор из списка.
export default function GameFormPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const wantedId = Number(String(params.get('b') || '').split(',')[0]) || null;

  const [bookings, setBookings] = useState(null);
  const [loadedAt, setLoadedAt] = useState(0); // «сейчас» на момент загрузки: ещё не начавшиеся брони
  const [chosen, setChosen] = useState(null);  // id первой брони выбранной серии
  const [format, setFormat] = useState(5);
  const [have, setHave] = useState(1);
  const [level, setLevel] = useState('amateur');
  const [contactType, setContactType] = useState('telegram');
  const [contactValue, setContactValue] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    getMyBookings()
      .then((list) => { setLoadedAt(Date.now()); setBookings(list); })
      .catch((err) => setError(err.message));
  }, [user]);

  const runs = useMemo(() => (bookings ? groupRuns(bookings, loadedAt) : []), [bookings, loadedAt]);
  const wantedRun = wantedId ? runs.find((r) => r.ids.includes(wantedId)) : null;
  // Выбрана серия из ссылки, либо та, что пользователь выбрал руками, либо единственная
  const run = runs.find((r) => r.ids[0] === chosen) || wantedRun || (runs.length === 1 ? runs[0] : null);

  const total = format * 2;
  const haveClamped = Math.min(Math.max(have, 1), total - 1);
  const need = total - haveClamped;
  const share = run ? sharePerPlayer(run.total, total) : 0;
  const contact = CONTACTS.find((c) => c.id === contactType);

  if (loading) return <div className="skeleton" style={{ height: 240 }} role="status" aria-label="Загрузка" />;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!run) return;
    setError('');
    setBusy(true);
    try {
      const game = await createGame({
        bookingIds: run.ids, format, playersHave: haveClamped, level,
        comment: comment.trim(), contactType, contactValue,
      });
      navigate(`/games/${game.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <nav className="breadcrumbs">
        <Link to="/games">Открытые игры</Link> <span>/</span> Собрать команду
      </nav>
      <h1 className="page-title">Собрать команду</h1>
      {params.get('booked') && <p className="success-note">Бронь подтверждена. Осталось открыть набор игроков.</p>}
      <p className="muted">Откройте набор игроков на вашу бронь, и другие смогут присоединиться</p>

      {bookings === null && !error && <div className="skeleton" style={{ height: 160, marginTop: 16 }} role="status" aria-label="Загрузка" />}

      {bookings && runs.length === 0 && (
        <div className="card-box game-empty">
          <p><b>Нет брони, на которую можно собрать команду.</b></p>
          <p className="muted small">Сбор открывается на ваше подтверждённое бронирование, которое ещё не началось и на которое набор не открыт.</p>
          <Link className="btn" to="/fields">Забронировать поле</Link>
        </div>
      )}

      {bookings && runs.length > 0 && (
        <form className="game-form" onSubmit={handleSubmit}>
          <div className="game-form__cols">
            <div className="form">
              <fieldset className="runs">
                <legend className="field-label">Ваша бронь</legend>
                {wantedId && !wantedRun && (
                  <p className="error">Эта бронь недоступна для набора: набор уже открыт, она отменена или игра началась. Выберите другую.</p>
                )}
                {runs.map((r) => (
                  <label key={r.ids[0]} className={run === r ? 'run run--active' : 'run'}>
                    <input type="radio" name="run" checked={run === r} onChange={() => setChosen(r.ids[0])} />
                    <span>
                      <b>{r.field.name}</b>
                      <span className="muted small"> {formatDay(r.startTime)} · {timeOf(r.startTime)} – {timeOf(r.endTime)} · {formatHours(hoursOf(r))}</span>
                      <span className="small"> {formatPrice(r.total)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              <div className="game-form__row">
                <label className="field-label">Формат игры
                  <select className="input" value={format} onChange={(e) => setFormat(Number(e.target.value))}>
                    {FORMATS.map((f) => <option key={f} value={f}>{f}×{f} ({f * 2} игроков)</option>)}
                  </select>
                </label>
                <label className="field-label">Уровень игры
                  <select className="input" value={level} onChange={(e) => setLevel(e.target.value)}>
                    {LEVELS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                  </select>
                </label>
              </div>

              <label className="field-label">Сколько игроков уже есть (с вами)
                <input className="input" type="number" min="1" max={total - 1} step="1" value={have}
                  onChange={(e) => setHave(Number(e.target.value) || 1)} required />
              </label>

              <div className="game-form__row">
                <label className="field-label">Как связаться
                  <select className="input" value={contactType} onChange={(e) => setContactType(e.target.value)}>
                    {CONTACTS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </label>
                <label className="field-label">{contact.label}
                  <input className="input" value={contactValue} onChange={(e) => setContactValue(e.target.value)}
                    placeholder={contact.placeholder} required maxLength={100} autoComplete="off" />
                </label>
              </div>
              <p className="muted small game-form__hint">Контакт увидите вы и те, кто присоединился к игре. Остальным он не показывается.</p>

              <label className="field-label">Комментарий
                <textarea className="input" rows={3} value={comment} maxLength={300}
                  onChange={(e) => setComment(e.target.value)} placeholder="Например: нужен вратарь, скидываемся поровну" />
                <span className="muted small">{comment.length} / 300</span>
              </label>
            </div>

            <aside className="panel">
              <h3 className="panel__title">Что увидят игроки</h3>
              <dl className="breakdown">
                <dt>Формат</dt><dd>{format}×{format}</dd>
                <dt>Нужно ещё</dt><dd>{need} из {total} {placesWord(need)}</dd>
                <dt>Аренда</dt><dd>{run ? formatPrice(run.total) : '—'}</dd>
              </dl>
              <div className="panel__total">
                <span className="muted small">≈ с человека</span><b>{run ? formatPrice(share) : '—'}</b>
              </div>
              <p className="muted small">{run ? `${formatPrice(run.total)} ÷ ${total} игроков, округлено вверх. Расчёт ориентировочный.` : 'Выберите бронь, чтобы увидеть долю.'}</p>
              {error && <p className="error">{error}</p>}
              <button className="btn btn--block" type="submit" disabled={busy || !run}>Открыть набор игроков</button>
              <Link className="btn btn--outline btn--block" to="/games">Отмена</Link>
            </aside>
          </div>
        </form>
      )}
      {error && bookings === null && <p className="error">{error}</p>}
    </section>
  );
}
