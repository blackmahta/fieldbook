import { useState } from 'react';

// Схематичная площадка: показывается, если у поля нет фото или фото не загрузилось.
const THEMES = {
  football: { bg: '#2f9e44', alt: '#37b24d', line: '#ffffff' },
  basketball: { bg: '#2b6cb0', alt: '#3182ce', line: '#ffffff' },
  volleyball: { bg: '#d9a441', alt: '#e3b25a', line: '#ffffff' },
  tennis: { bg: '#3b7dd8', alt: '#4a8be6', line: '#ffffff' },
  other: { bg: '#64748b', alt: '#748399', line: '#ffffff' },
};

function Placeholder({ field, className }) {
  const t = THEMES[field?.sportCode] || THEMES.other;
  return (
    <svg
      className={`field-image ${className}`}
      viewBox="0 0 400 240"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={field ? field.name : 'Площадка'}
    >
      <rect width="400" height="240" fill={t.bg} />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={i * 80} width="40" height="240" fill={t.alt} opacity=".55" />
      ))}
      <g fill="none" stroke={t.line} strokeWidth="3" opacity=".9">
        <rect x="24" y="24" width="352" height="192" rx="4" />
        <line x1="200" y1="24" x2="200" y2="216" />
        <circle cx="200" cy="120" r="34" />
        <rect x="24" y="72" width="56" height="96" />
        <rect x="320" y="72" width="56" height="96" />
      </g>
    </svg>
  );
}

// Фото поля. index выбирает снимок из field.photos (для галереи).
export default function FieldImage({ field, index = 0, className = '' }) {
  const [failed, setFailed] = useState(false);
  const photos = field?.photos?.length ? field.photos : field?.photoUrl ? [field.photoUrl] : [];
  const src = photos.length ? photos[index % photos.length] : null;

  if (!src || failed) return <Placeholder field={field} className={className} />;
  return (
    <img
      className={`field-image ${className}`}
      src={src}
      alt={field.name}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
