import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getGames, getMyGames } from '../api/api.js';
import GameCard from '../components/GameCard.jsx';
import { SkeletonGrid } from '../components/Skeleton.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { FORMATS, LEVELS } from '../utils/games.js';

const plural = (n) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'игра';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'игры';
  return 'игр';
};

// «Открытые игры»: сборы команд в Бишкеке + вкладка «Мои игры»
export default function GamesPage() {
  const { user, loading } = useAuth();
  const [tab, setTab] = useState('open'); // open | mine
  const [format, setFormat] = useState('');
  const [level, setLevel] = useState('');
  const [date, setDate] = useState('');
  const [onlyFree, setOnlyFree] = useState(false);
  const [games, setGames] = useState(null);
  const [error, setError] = useState('');
  const [today] = useState(() => new Date().toLocaleDateString('sv-SE')); // нельзя выбрать прошедшую дату

  useEffect(() => {
    if (tab === 'mine' && !user) return undefined; // для гостя вместо списка приглашение войти
    let alive = true;
    // Небольшая задержка, чтобы не слать запрос на каждое изменение фильтра
    const timer = setTimeout(() => {
      const request = tab === 'mine' ? getMyGames() : getGames({ format, level, date, onlyFree });
      request
        .then((list) => { if (alive) { setGames(list); setError(''); } })
        .catch((err) => { if (alive) setError(err.message); });
    }, 150);
    return () => { alive = false; clearTimeout(timer); };
  }, [tab, user, format, level, date, onlyFree]);

  const shown = tab === 'mine' && !user ? [] : games;

  return (
    <section>
      <div className="games-head">
        <div>
          <h1 className="page-title">Открытые игры</h1>
          <p className="muted">Найдите команду или соберите свою на забронированном поле</p>
        </div>
        <Link to="/games/new" className="btn">Собрать команду</Link>
      </div>

      <div className="tabs">
        <button className={tab === 'open' ? 'tab tab--active' : 'tab'} onClick={() => { setTab('open'); setGames(null); }}>Открытые игры</button>
        <button className={tab === 'mine' ? 'tab tab--active' : 'tab'} onClick={() => { setTab('mine'); setGames(null); }}>Мои игры</button>
      </div>

      {tab === 'open' && (
        <div className="games-filters">
          <label className="field-label">Формат
            <select className="input" value={format} onChange={(e) => setFormat(e.target.value)}>
              <option value="">Любой</option>
              {FORMATS.map((f) => <option key={f} value={f}>{f}×{f}</option>)}
            </select>
          </label>
          <label className="field-label">Уровень
            <select className="input" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">Любой</option>
              {LEVELS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          <label className="field-label">Дата
            <input className="input" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} />
            Только со свободными местами
          </label>
        </div>
      )}

      {error && <p className="error">{error}</p>}

      {tab === 'mine' && !loading && !user && (
        <p className="muted"><Link to="/login" state={{ from: '/games' }} className="link">Войдите</Link>, чтобы увидеть свои игры.</p>
      )}
      {shown && shown.length > 0 && <p className="muted small">Найдено {shown.length} {plural(shown.length)}</p>}
      {shown && shown.length === 0 && !(tab === 'mine' && !user) && (
        <p>
          {tab === 'mine'
            ? <>Вы пока не участвуете в играх. <button className="link-btn link" onClick={() => setTab('open')}>Найти игру</button></>
            : 'Открытых игр по вашим условиям нет. Попробуйте изменить фильтры или соберите свою команду.'}
        </p>
      )}
      {shown === null && !error && !(tab === 'mine' && !user) && <SkeletonGrid count={6} />}
      <div className="grid">
        {shown?.map((g, i) => <GameCard key={g.id} game={g} index={i} />)}
      </div>
    </section>
  );
}
