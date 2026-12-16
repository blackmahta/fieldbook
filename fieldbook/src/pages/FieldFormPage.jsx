import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { createField, getField, updateField } from '../api/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import MapPicker from '../components/MapPicker.jsx';
import { hasCoords } from '../utils/geo.js';
import { CURRENCY } from '../utils/format.js';

const SPORTS = [
  ['football', 'Футбол'],
  ['basketball', 'Баскетбол'],
  ['volleyball', 'Волейбол'],
  ['tennis', 'Теннис'],
  ['other', 'Другое'],
];
const DISTRICTS = ['Октябрьский', 'Свердловский', 'Ленинский', 'Первомайский']; // районы Бишкека

const EMPTY = { name: '', sport: 'football', district: '', address: '', description: '', pricePerHour: '', isIndoor: '', formats: [], area: '' };
const FORMATS = ['5x5', '6x6', '7x7', '11x11'];
const AREA_HINTS = ['Асанбай', 'Джал', 'Восток-5', 'Центр', 'Южные микрорайоны', 'Аламедин', 'Орто-Сай']; // микрорайоны для AI-поиска

// Одна страница для двух режимов: /fields/new (создание) и /fields/:id/edit (изменение).
export default function FieldFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [form, setForm] = useState(EMPTY);
  const [point, setPoint] = useState(null); // { lat, lng } | null
  const [status, setStatus] = useState(editing ? 'loading' : 'ok'); // loading | ok | notfound | forbidden
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing || !user) return;
    getField(id)
      .then((f) => {
        if (!f) return setStatus('notfound');
        if (user.role !== 'admin' && f.ownerId !== user.id) return setStatus('forbidden');
        setForm({
          name: f.name, sport: f.sportCode, district: f.district || '', address: f.address,
          description: f.description || '', pricePerHour: String(f.pricePerHour),
          isIndoor: f.isIndoor === null || f.isIndoor === undefined ? '' : String(f.isIndoor),
          formats: f.formats || [], area: f.area || '',
        });
        setPoint(hasCoords(f.latitude, f.longitude) ? { lat: f.latitude, lng: f.longitude } : null);
        return setStatus('ok');
      })
      .catch((err) => { setError(err.message); setStatus('ok'); });
  }, [editing, id, user]);

  if (loading) return <div className="skeleton" style={{ height: 240 }} role="status" aria-label="Загрузка" />;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (user.role !== 'owner' && user.role !== 'admin') {
    return (
      <section className="center-card card-box">
        <h1 className="center-card__title">Только для владельцев</h1>
        <p className="muted small">Добавлять и менять поля могут владельцы площадок. Ваша роль: игрок.</p>
        <Link className="btn btn--block" to="/fields">К полям</Link>
      </section>
    );
  }
  if (status === 'loading') return <div className="skeleton" style={{ height: 240 }} role="status" aria-label="Загрузка" />;
  if (status === 'notfound') return <p>Поле не найдено</p>;
  if (status === 'forbidden') return <p className="error">Это поле принадлежит другому владельцу</p>;

  const toggleFormat = (fmt) => setForm((f) => ({
    ...f, formats: f.formats.includes(fmt) ? f.formats.filter((x) => x !== fmt) : [...f.formats, fmt],
  }));
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const body = {
      ...form,
      pricePerHour: form.pricePerHour,
      isIndoor: form.isIndoor === '' ? null : form.isIndoor === 'true',
      formats: form.formats,
      area: form.area.trim() || null,
      latitude: point ? point.lat : null,
      longitude: point ? point.lng : null,
    };
    try {
      const saved = editing ? await updateField(id, body) : await createField(body);
      navigate(`/fields/${saved.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <section>
      <nav className="breadcrumbs">
        <Link to="/fields">Поля</Link> <span>/</span> {editing ? 'Изменить поле' : 'Новое поле'}
      </nav>
      <h1 className="page-title">{editing ? 'Изменить поле' : 'Добавить поле'}</h1>
      {!editing && <p className="muted small">После сохранения для поля автоматически появятся часовые слоты 08:00 – 22:00 на ближайшие 14 дней.</p>}

      <form className="form field-form" onSubmit={handleSubmit}>
        <div className="field-form__cols">
          <div className="form">
            <label className="field-label">Название
              <input className="input" value={form.name} onChange={set('name')} required minLength={2} maxLength={150} placeholder="Название площадки" />
            </label>
            <label className="field-label">Вид спорта
              <select className="input" value={form.sport} onChange={set('sport')}>
                {SPORTS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </label>
            <label className="field-label">Район
              <input className="input" list="districts" value={form.district} onChange={set('district')} maxLength={100} placeholder="Октябрьский" />
              <datalist id="districts">{DISTRICTS.map((d) => <option key={d} value={d} />)}</datalist>
            </label>
            <label className="field-label">Адрес
              <input className="input" value={form.address} onChange={set('address')} required minLength={3} maxLength={255} placeholder="ул. Токтогула, 66а" />
            </label>
            <label className="field-label">Тип покрытия
              <select className="input" value={form.isIndoor} onChange={set('isIndoor')}>
                <option value="">Не указано</option>
                <option value="true">Крытое (манеж, зал)</option>
                <option value="false">Открытое</option>
              </select>
            </label>
            <fieldset className="formats">
              <legend className="field-label">Форматы игры (для умного поиска)</legend>
              {FORMATS.map((fmt) => (
                <label key={fmt} className="check">
                  <input type="checkbox" checked={form.formats.includes(fmt)} onChange={() => toggleFormat(fmt)} /> {fmt.replace('x', '×')}
                </label>
              ))}
            </fieldset>
            <label className="field-label">Микрорайон
              <input className="input" list="area-hints" value={form.area} onChange={set('area')} maxLength={60} placeholder="Асанбай, Джал, Восток-5…" />
              <datalist id="area-hints">{AREA_HINTS.map((a) => <option key={a} value={a} />)}</datalist>
            </label>
            <label className="field-label">Цена за час, {CURRENCY}
              <input className="input" type="number" min="0" max="1000000" step="10" value={form.pricePerHour} onChange={set('pricePerHour')} required placeholder="1500" />
            </label>
            <label className="field-label">Описание
              <textarea className="input" rows={4} value={form.description} onChange={set('description')} maxLength={2000} placeholder="Покрытие, размер, освещение, раздевалки" />
            </label>
          </div>

          <div>
            <span className="field-label">Расположение на карте</span>
            <MapPicker value={point} onChange={setPoint} />
            {point && <button type="button" className="link-btn small" onClick={() => setPoint(null)}>Убрать точку</button>}
          </div>
        </div>

        {error && <p className="error">{error}</p>}
        <div className="field-form__actions">
          <button className="btn" type="submit" disabled={busy}>{editing ? 'Сохранить' : 'Создать поле'}</button>
          <Link className="btn btn--outline" to={editing ? `/fields/${id}` : '/fields'}>Отмена</Link>
        </div>
      </form>
    </section>
  );
}
