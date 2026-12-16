// Серые «заглушки» на время загрузки данных.
export function SkeletonCard() {
  return (
    <div className="field-card skeleton-card" aria-hidden="true">
      <div className="skeleton" style={{ height: 160, borderRadius: 0 }} />
      <div className="field-card__body">
        <div className="skeleton" style={{ height: 10, width: '30%' }} />
        <div className="skeleton" style={{ height: 18, width: '70%' }} />
        <div className="skeleton" style={{ height: 12, width: '55%' }} />
        <div className="skeleton" style={{ height: 38, marginTop: 10 }} />
      </div>
    </div>
  );
}

export function SkeletonGrid({ count = 3 }) {
  return (
    <div className="grid" role="status" aria-label="Загрузка">
      {Array.from({ length: count }, (_, i) => <SkeletonCard key={i} />)}
    </div>
  );
}

export function SkeletonSlots({ count = 8 }) {
  return (
    <div className="slots" role="status" aria-label="Загрузка">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: 42 }} />
      ))}
    </div>
  );
}

export function SkeletonRows({ count = 2 }) {
  return (
    <div className="booking-list" role="status" aria-label="Загрузка">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: 88, borderRadius: 12 }} />
      ))}
    </div>
  );
}
