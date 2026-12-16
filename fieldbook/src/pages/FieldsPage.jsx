import { useEffect, useState } from 'react';
import { getFields } from '../api/api.js';
import AiSearch from '../components/AiSearch.jsx';
import FieldCard from '../components/FieldCard.jsx';
import { SkeletonGrid } from '../components/Skeleton.jsx';

const SPORTS = [
  ['', 'Все виды спорта'],
  ['football', 'Футбол'],
  ['basketball', 'Баскетбол'],
  ['volleyball', 'Волейбол'],
  ['tennis', 'Теннис'],
  ['other', 'Другое'],
];

const plural = (n) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'поле';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'поля';
  return 'полей';
};

export default function FieldsPage() {
  const [fields, setFields] = useState(null);
  const [q, setQ] = useState('');
  const [sport, setSport] = useState('');
  const [error, setError] = useState('');
  const [aiActive, setAiActive] = useState(false); // идёт AI-поиск: обычный каталог скрыт

  useEffect(() => {
    // Небольшая задержка, чтобы не слать запрос на каждую букву
    const timer = setTimeout(() => {
      getFields({ q: q.trim(), sport })
        .then((list) => { setFields(list); setError(''); })
        .catch((err) => setError(err.message));
    }, 250);
    return () => clearTimeout(timer);
  }, [q, sport]);

  return (
    <section>
      <h1 className="page-title">Поля</h1>
      <p className="muted">Найдите площадку для своей следующей игры</p>

      <AiSearch onActiveChange={setAiActive} />

      {!aiActive && (
        <>
        <div className="filters">
          <label className="field-label">Поиск
            <input className="input" placeholder="Название поля" value={q}
              onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className="field-label">Вид спорта
            <select className="input" value={sport} onChange={(e) => setSport(e.target.value)}>
              {SPORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>

        {error && <p className="error">{error}</p>}
        {fields && <p className="muted small">Найдено {fields.length} {plural(fields.length)}</p>}
        {fields?.length === 0 && <p>По вашему запросу ничего не найдено.</p>}
        {fields === null && !error && <SkeletonGrid count={6} />}
        <div className="grid">
          {fields?.map((field, i) => <FieldCard key={field.id} field={field} index={i} />)}
        </div>
        </>
      )}
    </section>
  );
}
