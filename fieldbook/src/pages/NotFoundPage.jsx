import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <section className="not-found">
      <div className="not-found__code">404</div>
      <h1>Страница не найдена</h1>
      <p className="muted">Возможно, она была перемещена или адрес указан неверно.</p>
      <Link to="/" className="btn">На главную</Link>
    </section>
  );
}
