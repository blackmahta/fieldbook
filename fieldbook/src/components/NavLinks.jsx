import { hasCoords, navigatorLinks } from '../utils/geo.js';

// Кнопка «Открыть в навигаторе» с выбором сервиса.
// <details> работает без JS-состояния и управляется с клавиатуры.
export default function NavLinks({ latitude, longitude }) {
  if (!hasCoords(latitude, longitude)) return null;
  const links = navigatorLinks(latitude, longitude);

  return (
    <details className="navmenu">
      <summary className="btn btn--outline">Открыть в навигаторе <span aria-hidden="true">▾</span></summary>
      <ul className="navmenu__list">
        {links.map((l) => (
          <li key={l.id}>
            <a href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>
          </li>
        ))}
      </ul>
    </details>
  );
}
