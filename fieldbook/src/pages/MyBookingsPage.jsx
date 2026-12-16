import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { cancelBooking, getMyBookings } from '../api/api.js';
import { SkeletonRows } from '../components/Skeleton.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDay } from '../utils/format.js';

const timeOf = (iso) =>
  new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

export default function MyBookingsPage() {
  const { user, loading, expire } = useAuth();
  const navigate = useNavigate();
  const [bookings, setBookings] = useState(null); // null = ещё грузим
  const [loadedAt, setLoadedAt] = useState(0); // момент загрузки списка: от него считаем «предстоящие»
  const [tab, setTab] = useState('upcoming');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    getMyBookings()
      .then((list) => {
        setLoadedAt(Date.now());
        setBookings(list);
      })
      .catch((err) => {
        if (err.status === 401) expire();
        else setError(err.message);
      });
  }, [expire]);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate('/login', { state: { from: '/my-bookings' }, replace: true });
      return;
    }
    load();
  }, [user, loading, navigate, load]);

  async function handleCancel(id) {
    if (!window.confirm('Отменить бронь?')) return;
    setError('');
    try {
      await cancelBooking(id);
    } catch (err) {
      setError(err.message);
    }
    load();
  }

  if (!user) return null;

  const isUpcoming = (b) => b.status === 'confirmed' && new Date(b.startTime).getTime() > loadedAt;
  const list = (bookings || []).filter((b) => (tab === 'upcoming' ? isUpcoming(b) : !isUpcoming(b)));
  // Предстоящие: ближайшие сверху. Прошедшие: недавние сверху (API уже отдаёт по убыванию).
  if (tab === 'upcoming') list.sort((a, b) => new Date(a.startTime) - new Date(b.startTime));

  return (
    <section>
      <h1 className="page-title">Мои брони</h1>
      <p className="muted">Управляйте своими играми</p>

      <div className="tabs">
        <button className={tab === 'upcoming' ? 'tab tab--active' : 'tab'} onClick={() => setTab('upcoming')}>Предстоящие</button>
        <button className={tab === 'past' ? 'tab tab--active' : 'tab'} onClick={() => setTab('past')}>Прошедшие</button>
      </div>

      {error && <p className="error">{error}</p>}
      {bookings === null && !error && <SkeletonRows />}
      {bookings && list.length === 0 && (
        <p className="muted">
          {tab === 'upcoming' ? <>Предстоящих броней нет. <Link to="/fields" className="link">Найти поле</Link></> : 'Прошедших броней нет.'}
        </p>
      )}

      <div className="booking-list">
        {list.map((b, i) => (
          <article className="booking-card appear" style={{ '--i': i }} key={b.id}>
            <div>
              <h3>{b.field.name}</h3>
              <p className="muted small">{formatDay(b.startTime)} · {timeOf(b.startTime)} – {timeOf(b.endTime)}</p>
              {b.status === 'cancelled'
                ? <span className="status status--cancelled">Отменена</span>
                : isUpcoming(b)
                  ? <span className="status status--ok">Подтверждена</span>
                  : <span className="status status--done">Завершена</span>}
            </div>
            {isUpcoming(b) && (
              <div className="booking-card__actions">
                {b.gameId
                  ? <Link className="btn btn--outline" to={`/games/${b.gameId}`}>Набор игроков</Link>
                  : <Link className="btn btn--outline" to={`/games/new?b=${b.id}`}>Собрать команду</Link>}
                <button className="btn btn--outline" onClick={() => handleCancel(b.id)}>Отменить</button>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
