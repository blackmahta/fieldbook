import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getFields } from '../api/api.js';
import FieldCard from '../components/FieldCard.jsx';
import FieldImage from '../components/FieldImage.jsx';
import { SkeletonGrid } from '../components/Skeleton.jsx';

const STEPS = [
  { n: '01', title: 'Найдите площадку', text: 'Выберите вид спорта и подходящее место.' },
  { n: '02', title: 'Выберите время', text: 'Проверьте свободные слоты на нужную дату.' },
  { n: '03', title: 'Играйте', text: 'Подтвердите бронь и приходите с командой.' },
];

export default function HomePage() {
  const [fields, setFields] = useState(null);

  useEffect(() => {
    getFields().then((all) => setFields(all.slice(0, 3))).catch(() => setFields([]));
  }, []);

  return (
    <>
      <section className="hero">
        <div className="hero__text">
          <span className="eyebrow">Игра начинается здесь</span>
          <h1>Найди свободное поле за пару кликов</h1>
          <p>Выберите площадку, удобное время и собирайте команду.</p>
          <Link to="/fields" className="btn">Найти поле</Link>
        </div>
        <FieldImage field={fields?.[0] || { sportCode: 'football', name: 'Футбольное поле' }} className="hero__image" />
      </section>

      <section className="section">
        <h2>Как это работает</h2>
        <div className="steps">
          {STEPS.map((s) => (
            <div key={s.n} className="step">
              <span className="step__n">{s.n}</span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      {(fields === null || fields.length > 0) && (
        <section className="section">
          <h2>Популярные поля</h2>
          <p className="muted">Площадки, которые выбирают чаще всего</p>
          {fields === null ? <SkeletonGrid /> : (
            <div className="grid">
              {fields.map((f, i) => <FieldCard key={f.id} field={f} index={i} />)}
            </div>
          )}
        </section>
      )}
    </>
  );
}
