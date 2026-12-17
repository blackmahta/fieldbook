// Рейтинг игрока: средняя оценка со звездой и число оценок.
export function RatingBadge({ avg, count }) {
  if (!count) return <span className="rating rating--none">без оценок</span>;
  return (
    <span className="rating" title={`${count} ${count === 1 ? 'оценка' : 'оценок'}`}>
      <span className="rating__star" aria-hidden="true">★</span> {avg.toFixed(1)} <span className="muted small">({count})</span>
    </span>
  );
}

// Выбор оценки от 1 до 5. Нажатие сразу отправляет оценку, изменить её потом нельзя.
export function RatingPicker({ name, disabled, onPick }) {
  return (
    <span className="rate-pick" role="group" aria-label={`Оценить игрока ${name}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className="rate-pick__btn"
          disabled={disabled}
          aria-label={`${n} из 5`}
          onClick={() => onPick(n)}
        >
          ★
        </button>
      ))}
    </span>
  );
}
