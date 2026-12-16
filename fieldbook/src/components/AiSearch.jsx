import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { aiSearch } from '../api/api.js';
import { bookingLink, buildTags, EXAMPLES, without } from '../utils/aiTags.js';
import { formatPrice } from '../utils/format.js';
import FieldImage from './FieldImage.jsx';

const PLACEHOLDER = 'Опишите игру: крытый манеж 6×6 в Асанбае сегодня после 20:00 до 3000 сом';

// Умный поиск над каталогом: текст на обычном языке, ниже теги распознанных условий и подходящие слоты.
// onActiveChange(true|false) сообщает странице, показывать ли обычный каталог.
export default function AiSearch({ onActiveChange }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0); // ответ устаревшего запроса не должен перетирать новый

  async function run(body) {
    const id = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const data = await aiSearch(body);
      if (id !== seq.current) return;
      setResult(data);
      onActiveChange(true);
    } catch (err) {
      if (id !== seq.current) return;
      setError(err.message);
    } finally {
      if (id === seq.current) setBusy(false);
    }
  }

  function submit(e) {
    e.preventDefault();
    const query = text.trim();
    if (query) run({ query });
  }

  function pickExample(example) {
    setText(example);
    run({ query: example });
  }

  function removeTag(tag) {
    const filters = without(result.filters, tag.drop);
    if (buildTags(filters).length === 0) reset();
    else run({ filters });
  }

  function relax(suggestion) {
    run({ filters: without(result.filters, suggestion.drop) });
  }

  function reset() {
    seq.current += 1;
    setResult(null);
    setError('');
    setBusy(false);
    setText('');
    onActiveChange(false);
  }

  const tags = result ? buildTags(result.filters) : [];

  return (
    <div className="ai" aria-busy={busy}>
      <form className="ai__form" onSubmit={submit} role="search" aria-label="Умный поиск поля">
        <span className="ai__badge" aria-hidden="true">AI</span>
        <input className="input ai__input" value={text} maxLength={300} placeholder={PLACEHOLDER}
          aria-label="Опишите, какое поле нужно" onChange={(e) => setText(e.target.value)} />
        <button className="btn" type="submit" disabled={busy || !text.trim()}>{busy ? 'Ищем…' : 'Найти'}</button>
      </form>

      {!result && (
        <div className="ai__examples">
          <span className="muted small">Например:</span>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="chip" onClick={() => pickExample(ex)} disabled={busy}>{ex}</button>
          ))}
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      {result && (
        <div className="ai__result">
          <div className="ai__tags">
            {tags.map((tag) => (
              <span key={tag.key} className="ai-tag">
                {tag.label}
                <button type="button" className="ai-tag__x" aria-label={`Убрать условие: ${tag.label}`} onClick={() => removeTag(tag)} disabled={busy}>×</button>
              </span>
            ))}
            <button type="button" className="link-btn small" onClick={reset}>Сбросить AI-поиск</button>
          </div>
          <p className="ai__explain">{result.explanation}</p>
          {result.source === 'rules' && <p className="muted small">Распознано без ИИ, по ключевым словам. Проверьте теги выше.</p>}
          <p className={result.fields.length ? 'ai__summary' : 'ai__summary ai__summary--empty'} role="status">{result.summary}</p>

          {result.fields.length === 0 && result.suggestions.length > 0 && (
            <div className="ai__suggest">
              {result.suggestions.map((s) => (
                <button key={s.label} type="button" className="chip" onClick={() => relax(s)} disabled={busy}>
                  {s.label}: {s.fields} {s.fields === 1 ? 'поле' : 'поля(ей)'}, {s.slots} слотов
                </button>
              ))}
            </div>
          )}

          <div className="ai__list">
            {result.fields.map((f) => (
              <article key={f.id} className="ai-card">
                <Link to={`/fields/${f.id}`} className="ai-card__media"><FieldImage field={f} /></Link>
                <div className="ai-card__body">
                  <h3 className="ai-card__title"><Link to={`/fields/${f.id}`}>{f.name}</Link></h3>
                  <p className="field-card__meta"><span aria-hidden="true">⌖</span> {f.address}</p>
                  <p className="muted small">
                    {[f.isIndoor === null ? null : (f.isIndoor ? 'Крытое' : 'Открытое'), f.formats.length ? f.formats.map((x) => x.replace('x', '×')).join(', ') : null, f.area].filter(Boolean).join(' · ')}
                  </p>
                  <div className="ai-slots" role="list" aria-label={`Свободное время: ${f.name}`}>
                    {f.slots.map((s) => (
                      <Link key={s.id} role="listitem" className="slot ai-slot" to={bookingLink(f.id, s)}>
                        <strong>{s.time}</strong><small>{formatPrice(s.price)}</small>
                      </Link>
                    ))}
                  </div>
                  {f.slotsTotal > f.slots.length && (
                    <Link className="small" to={`/fields/${f.id}/book?date=${f.slots[0].date}`}>Ещё {f.slotsTotal - f.slots.length} слотов</Link>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
