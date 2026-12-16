import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getField } from '../api/api.js';
import FieldImage from '../components/FieldImage.jsx';
import FieldMap from '../components/FieldMap.jsx';
import NavLinks from '../components/NavLinks.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatPrice } from '../utils/format.js';

export default function FieldDetailsPage() {
  const { id } = useParams(); // id берётся из адреса /fields/:id
  const { user } = useAuth();
  const [field, setField] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ok | notfound | error
  const [error, setError] = useState('');

  useEffect(() => {
    setStatus('loading');
    getField(id)
      .then((f) => {
        setField(f);
        setStatus(f ? 'ok' : 'notfound');
      })
      .catch((err) => {
        setError(err.message);
        setStatus('error');
      });
  }, [id]);

  if (status === 'loading') return <div className="skeleton" style={{ height: 340 }} role="status" aria-label="Загрузка" />;
  if (status === 'error') return <p className="error">{error}</p>;
  if (status === 'notfound') return <p>Поле не найдено</p>;

  const canEdit = user && (user.role === 'admin' || (user.role === 'owner' && user.id === field.ownerId));

  return (
    <section>
      <nav className="breadcrumbs">
        <Link to="/fields">Поля</Link> <span>/</span> {field.name}
      </nav>
      <h1 className="page-title">{field.name}</h1>
      <p className="muted small">⌖ {field.address} · {field.sport}</p>

      <div className="gallery">
        <FieldImage field={field} index={0} className="gallery__main" />
        <FieldImage field={field} index={1} className="gallery__side" />
        <FieldImage field={field} index={2} className="gallery__side" />
      </div>

      <div className="details">
        <div>
          <h2>О площадке</h2>
          <p className="muted">{field.description || 'Описание скоро появится.'}</p>

          <h3 className="details__sub">Характеристики</h3>
          <dl className="specs">
            <dt>Вид спорта</dt><dd>{field.sport}</dd>
            {field.district && (<><dt>Район</dt><dd>{field.district}</dd></>)}
            <dt>Адрес</dt><dd>{field.address}</dd>
          </dl>

          <div className="map-block">
            <div className="map-block__head">
              <h3 className="details__sub">Расположение</h3>
              <NavLinks latitude={field.latitude} longitude={field.longitude} />
            </div>
            <FieldMap field={field} />
          </div>
        </div>

        <aside className="panel">
          <span className="muted small">Стоимость аренды</span>
          <p className="panel__price">{formatPrice(field.pricePerHour)} / час</p>
          <Link to={`/fields/${field.id}/book`} className="btn btn--block">Выбрать время</Link>
          {canEdit && <Link to={`/fields/${field.id}/edit`} className="btn btn--outline btn--block">Изменить поле</Link>}
        </aside>
      </div>
    </section>
  );
}
