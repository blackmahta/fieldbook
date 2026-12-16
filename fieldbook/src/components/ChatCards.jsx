import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDay, formatPrice } from '../utils/format.js';

const fmt = (x) => x.replace('x', '×');

// Мини-карточка поля в ленте чата: выбираете время и жмёте «Забронировать»
export function ChatFieldCard({ field, onNavigate }) {
  const [slotId, setSlotId] = useState(field.slots[0]?.id);
  const slot = field.slots.find((s) => s.id === slotId) || field.slots[0];
  const place = field.area || field.district;
  const traits = [field.isIndoor === null ? null : (field.isIndoor ? 'Крытое' : 'Открытое'), field.formats.length ? field.formats.map(fmt).join(', ') : null].filter(Boolean);

  return (
    <article className="chat-card">
      <div className="chat-card__head">
        <Link to={`/fields/${field.id}`} className="chat-card__title" onClick={onNavigate}>{field.name}</Link>
        <span className="chat-card__price">от {formatPrice(field.minPrice)}</span>
      </div>
      <p className="chat-card__meta">{[place, ...traits].filter(Boolean).join(' · ')}</p>
      {slot && <p className="chat-card__date muted small">{formatDay(`${slot.date}T12:00:00`)}</p>}
      <div className="chat-slots" role="radiogroup" aria-label={`Время: ${field.name}`}>
        {field.slots.map((s) => (
          <button key={s.id} type="button" role="radio" aria-checked={s.id === slot?.id}
            className={`chat-slot${s.id === slot?.id ? ' chat-slot--active' : ''}`} onClick={() => setSlotId(s.id)}>
            {s.time}
          </button>
        ))}
        {field.slotsTotal > field.slots.length && <span className="muted small">и ещё {field.slotsTotal - field.slots.length}</span>}
      </div>
      {slot && (
        <Link className="btn btn--block chat-card__cta" onClick={onNavigate}
          to={`/fields/${field.id}/book?date=${slot.date}&slot=${slot.id}`}>
          Забронировать {slot.time} · {formatPrice(slot.price)}
        </Link>
      )}
    </article>
  );
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bishkek' });

// Открытая игра: сколько мест осталось и сколько стоит участие
export function ChatGameCard({ game, onNavigate }) {
  return (
    <article className="chat-card">
      <div className="chat-card__head">
        <Link to={`/games/${game.id}`} className="chat-card__title" onClick={onNavigate}>{game.fieldName}</Link>
        <span className="chat-card__price">{formatPrice(game.pricePerPlayer)} / чел.</span>
      </div>
      <p className="chat-card__meta">{[game.district, game.formatLabel, game.levelLabel].filter(Boolean).join(' · ')}</p>
      <p className="chat-card__date muted small">
        {formatDay(game.startsAt)}, {timeOf(game.startsAt)} – {timeOf(game.endsAt)} · свободно мест: {game.spotsLeft} из {game.playersTotal}
      </p>
      <Link className="btn btn--outline btn--block chat-card__cta" to={`/games/${game.id}`} onClick={onNavigate}>Записаться</Link>
    </article>
  );
}
