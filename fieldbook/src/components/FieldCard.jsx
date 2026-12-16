import { Link } from 'react-router-dom';
import { formatPrice } from '../utils/format.js';
import FieldImage from './FieldImage.jsx';

// index нужен для плавного поочерёдного появления карточек в сетке
export default function FieldCard({ field, index = 0 }) {
  return (
    <article className="field-card appear" style={{ '--i': index }}>
      <Link to={`/fields/${field.id}`} className="field-card__media">
        <FieldImage field={field} />
      </Link>
      <div className="field-card__body">
        <span className="tag">{field.sport}</span>
        <h3 className="field-card__title">{field.name}</h3>
        <p className="field-card__meta">
          <span aria-hidden="true">⌖</span> {field.address}
        </p>
        <p className="field-card__price">{formatPrice(field.pricePerHour)} / час</p>
        <Link to={`/fields/${field.id}`} className="btn btn--outline btn--block">Подробнее</Link>
      </div>
    </article>
  );
}
