import { Link, Navigate, useLocation } from 'react-router-dom';
import { bookingNumber, formatPrice } from '../utils/format.js';
import { formatHours, formatLine } from '../utils/pricing.js';

export default function BookingSuccessPage() {
  const { state } = useLocation();
  // Страницу открыли напрямую, без брони: показывать нечего
  if (!state?.bookingId) return <Navigate to="/my-bookings" replace />;

  const ids = state.bookingIds?.length ? state.bookingIds : [state.bookingId];

  return (
    <section className="center-card card-box">
      <div className="success-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path className="success-icon__check" d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
      <h1 className="center-card__title">Бронь подтверждена!</h1>
      <p className="muted small">
        {ids.length > 1 ? 'Номера броней: ' : 'Номер брони '}{ids.map(bookingNumber).join(', ')}
      </p>

      <div className="summary">
        <b>{state.fieldName}</b>
        {state.fieldAddress && <p className="muted small">⌖ {state.fieldAddress}</p>}
        <p className="muted small">{state.day} · {state.range}{state.hours ? ` · ${formatHours(state.hours)}` : ''}</p>
        {state.lines?.length > 1 && state.lines.map((l) => (
          <p key={`${l.from}-${l.to}`} className="muted small">{l.from} – {l.to}: {formatLine(l)}</p>
        ))}
        <p className="muted small">Итого: {formatPrice(state.price)}</p>
      </div>

      <p className="muted small">Не хватает игроков? Откройте набор, и другие смогут присоединиться.</p>
      <div className="actions">
        <Link to={`/games/new?b=${ids.join(',')}`} className="btn">Собрать команду</Link>
        <Link to="/my-bookings" className="btn btn--outline">Мои брони</Link>
        <Link to="/" className="btn btn--outline">На главную</Link>
      </div>
    </section>
  );
}
