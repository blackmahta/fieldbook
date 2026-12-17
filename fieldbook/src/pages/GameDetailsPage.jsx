import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiError, cancelGame, getGame, joinGame, leaveGame, rateGame } from '../api/api.js';
import FieldMap from '../components/FieldMap.jsx';
import NavLinks from '../components/NavLinks.jsx';
import { RatingBadge, RatingPicker } from '../components/PlayerRating.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatPrice } from '../utils/format.js';
import { CONTACTS, STATUS, gameWhen, isRecruitingOver, placesWord, spotsText } from '../utils/games.js';

export default function GameDetailsPage() {
  const { id } = useParams();
  const { user, expire } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [game, setGame] = useState(null);
  const [state, setState] = useState('loading'); // loading | ok | notfound | error
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // user в зависимостях: после входа или выхода сервер отдаёт другую версию (контакт, «вы записаны»)
  useEffect(() => {
    let alive = true;
    getGame(id)
      .then((g) => { if (!alive) return; setGame(g); setState(g ? 'ok' : 'notfound'); })
      .catch((err) => { if (!alive) return; setError(err.message); setState('error'); });
    return () => { alive = false; };
  }, [id, user]);

  // Любое действие: запрос, обновлённая игра из ответа. Ошибки показываем, а игру перечитываем,
  // потому что мог кончиться набор или организатор отменил игру.
  async function act(fn, confirmText) {
    if (!user) {
      navigate('/login', { state: { from: location.pathname } });
      return;
    }
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError('');
    try {
      setGame(await fn(game.id));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        expire();
        navigate('/login', { state: { from: location.pathname } });
        return;
      }
      setError(err.message);
      getGame(id).then((g) => g && setGame(g)).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  if (state === 'loading') return <div className="skeleton" style={{ height: 340 }} role="status" aria-label="Загрузка" />;
  if (state === 'error') return <p className="error">{error}</p>;
  if (state === 'notfound') {
    return (
      <section className="center-card card-box">
        <h1 className="center-card__title">Игра не найдена</h1>
        <p className="muted small">Возможно, организатор удалил её или ссылка неверна.</p>
        <Link className="btn btn--block" to="/games">К открытым играм</Link>
      </section>
    );
  }

  const st = STATUS[game.status];
  const contactLabel = game.contact && CONTACTS.find((c) => c.id === game.contact.type)?.label;
  const pct = Math.round((game.playersCount / game.playersTotal) * 100);
  const active = game.status === 'open' || game.status === 'full';

  return (
    <section>
      <nav className="breadcrumbs">
        <Link to="/games">Открытые игры</Link> <span>/</span> {game.field.name}
      </nav>
      <h1 className="page-title">{game.formatLabel} · {game.field.name}</h1>
      <p className="muted small">{gameWhen(game)}</p>
      <p><span className={`status ${st.cls}`}>{st.label}</span></p>

      <div className="details game-details">
        <div>
          <h2>Об игре</h2>
          <dl className="specs">
            <dt>Формат</dt><dd>{game.formatLabel}, всего {game.playersTotal} игроков</dd>
            <dt>Уровень</dt><dd>{game.levelLabel}</dd>
            <dt>Организатор</dt><dd>{game.organizer.name}</dd>
            <dt>Адрес</dt><dd>{game.field.address}{game.field.district ? `, ${game.field.district}` : ''}</dd>
          </dl>
          {game.comment && (
            <>
              <h3 className="details__sub">Комментарий организатора</h3>
              <p className="game-comment">{game.comment}</p>
            </>
          )}

          <h3 className="details__sub">{game.status === 'finished' ? 'Кто играл' : 'Кто идёт'} ({game.playersCount} из {game.playersTotal})</h3>
          <div className="meter" role="img" aria-label={`Собрано ${game.playersCount} из ${game.playersTotal}`}>
            <div className={game.spotsLeft === 0 ? 'meter__bar meter__bar--full' : 'meter__bar'} style={{ width: `${pct}%` }} />
          </div>
          <ul className="players">
            {game.participants
              ? game.participants.map((p) => (
                <li key={p.id} className="players__row">
                  <span>
                    <b>{p.name}</b>
                    {p.isOrganizer && <span className="muted small"> организатор</span>}
                    {p.isMe && <span className="muted small"> · вы</span>}
                  </span>
                  <span className="players__rating">
                    <RatingBadge avg={p.ratingAvg} count={p.ratingCount} />
                    {p.myStars !== null && <span className="muted small">ваша оценка: {p.myStars}</span>}
                    {p.canRate && (
                      <RatingPicker name={p.name} disabled={busy} onPick={(n) => act((gid) => rateGame(gid, p.id, n))} />
                    )}
                  </span>
                </li>
              ))
              : (
                <>
                  <li><b>{game.organizer.name}</b> <span className="muted small">организатор</span></li>
                  {game.players?.map((name, i) => <li key={`${name}-${i}`}>{name}</li>)}
                </>
              )}
            {game.playersCount > 1 + (game.players?.length || 0) && (
              <li className="muted">+ ещё {game.playersCount - 1 - (game.players?.length || 0)} игроков, которые пойдут с организатором</li>
            )}
            {!isRecruitingOver(game) && game.spotsLeft > 0 && <li className="players__free">Свободно: {game.spotsLeft} {placesWord(game.spotsLeft)}</li>}
          </ul>

          <div className="map-block">
            <div className="map-block__head">
              <h3 className="details__sub">Где играем</h3>
              <NavLinks latitude={game.field.latitude} longitude={game.field.longitude} />
            </div>
            <FieldMap field={game.field} />
            <p className="small"><Link className="link" to={`/fields/${game.field.id}`}>О площадке «{game.field.name}»</Link></p>
          </div>
        </div>

        <aside className="panel">
          <p className="panel__price">≈ {formatPrice(game.pricePerPlayer)} <small className="muted">с человека</small></p>
          <p className="muted small">
            Аренда {formatPrice(game.totalPrice)} ÷ {game.playersTotal} игроков. Расчёт ориентировочный: скидываетесь на месте, как договоритесь.
          </p>
          <div className="panel__total"><span className="muted small">{spotsText(game)}</span></div>

          {error && <p className="error">{error}</p>}

          {game.isOrganizer && active && (
            <button className="btn btn--outline btn--block" disabled={busy} onClick={() => act(cancelGame, 'Закрыть набор? Записавшиеся увидят, что игра отменена. Бронь поля останется, её можно отменить в «Моих бронях».')}>
              Отменить сбор
            </button>
          )}
          {!game.isOrganizer && game.isJoined && (game.status === 'open' || game.status === 'full') && (
            <button className="btn btn--outline btn--block" disabled={busy} onClick={() => act(leaveGame, 'Освободить место?')}>
              Покинуть игру
            </button>
          )}
          {!game.isOrganizer && !game.isJoined && (
            <button className="btn btn--block" disabled={busy || !game.canJoin} onClick={() => act(joinGame)}>
              {game.status === 'full' ? 'Команда собрана'
                : game.status === 'cancelled' ? 'Игра отменена'
                  : game.status === 'open' ? (user ? 'Присоединиться к игре' : 'Войти и присоединиться')
                    : 'Запись закрыта'}
            </button>
          )}

          {game.isJoined && <p className="success-note">Вы записаны на эту игру.</p>}
          {game.isOrganizer && <p className="success-note">Вы организатор этой игры.</p>}

          <div className="contact">
            <h3 className="panel__title">Связь с организатором</h3>
            {game.contact ? (
              <>
                <p className="muted small">{contactLabel}</p>
                <a className="btn btn--outline btn--block" href={game.contact.url} target="_blank" rel="noopener noreferrer">
                  {game.contact.type === 'telegram' ? `@${game.contact.value}` : game.contact.value}
                </a>
              </>
            ) : (
              <p className="muted small">Контакт откроется после записи на игру.</p>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
