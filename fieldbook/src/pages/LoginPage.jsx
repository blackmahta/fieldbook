import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login({ email, password });
      navigate(state?.from || '/', { replace: true }); // туда, откуда пришли (например, на бронь)
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="center-card card-box">
      <h1 className="center-card__title">С возвращением</h1>
      <p className="muted small">Войдите, чтобы управлять бронями</p>
      <form className="form" onSubmit={handleSubmit}>
        <label className="field-label">Email
          <input className="input" type="email" placeholder="you@example.com" value={email} required
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field-label">Пароль
          <input className="input" type="password" placeholder="Не менее 8 символов" value={password} required
            onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn--block" type="submit" disabled={busy}>Войти</button>
      </form>
      <p className="small">Нет аккаунта? <Link className="link" to="/register" state={state}>Зарегистрироваться</Link></p>
    </section>
  );
}
