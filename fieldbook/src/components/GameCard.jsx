import { Link } from 'react-router-dom';
import { formatPrice } from '../utils/format.js';
import { STATUS, gameWhen, isRecruitingOver, spotsText } from '../utils/games.js';

// Карточка сбора в списке «Открытые игры»
export default function GameCard({ game, index = 0 }) {
  const st = STATUS[game.status];
  const pct = Math.round((game.playersCount / game.playersTotal) * 100);
  const role = game.isOrganizer ? 'Вы организатор' : game.isJoined ? 'Вы записаны' : null;

  return (
    <article className="game-card appear" style={{ '--i': index }}>
      <div className="game-card__top">
        <span className="tag">{game.formatLabel} · {game.levelLabel}</span>
        <span className={`status ${st.cls}`}>{st.label}</span>
      </div>
      <h3 className="game-card__title">{game.field.name}</h3>
      <p className="muted small"><span aria-hidden="true">⌖</span> {game.field.address}{game.field.district ? ` · ${game.field.district}` : ''}</p>
      <p className="game-card__when">{gameWhen(game)}</p>

      <div className="meter" role="img" aria-label={`Собрано ${game.playersCount} из ${game.playersTotal}`}>
        <div className={game.spotsLeft === 0 ? 'meter__bar meter__bar--full' : 'meter__bar'} style={{ width: `${pct}%` }} />
      </div>
      <p className="small game-card__spots">
        <b>{spotsText(game)}</b>
        {!isRecruitingOver(game) && <span className="muted">{game.playersCount} из {game.playersTotal}</span>}
      </p>
      {role && <p className="game-card__role">{role}</p>}

      <div className="game-card__foot">
        <span className="game-card__price">≈ {formatPrice(game.pricePerPlayer)}<small>с человека</small></span>
        <Link to={`/games/${game.id}`} className={game.canJoin ? 'btn' : 'btn btn--outline'}>
          {game.canJoin ? 'Присоединиться' : 'Подробнее'}
        </Link>
      </div>
    </article>
  );
}
