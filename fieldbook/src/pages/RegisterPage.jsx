import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await register({ fullName, email, password, phone: phone.trim() || undefined });
      navigate(state?.from || '/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="center-card card-box">
      <h1 className="center-card__title">Создать аккаунт</h1>
      <p className="muted small">Начните бронировать площадки</p>
      <form className="form" onSubmit={handleSubmit}>
        <label className="field-label">Имя
          <input className="input" placeholder="Как вас зовут" value={fullName} required minLength={2}
            onChange={(e) => setFullName(e.target.value)} />
        </label>
        <label className="field-label">Email
          <input className="input" type="email" placeholder="you@example.com" value={email} required
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field-label">Телефон
          <input className="input" type="tel" placeholder="+7 (___) ___-__-__" value={phone}
            onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="field-label">Пароль
          <input className="input" type="password" placeholder="Не менее 8 символов" value={password}
            required minLength={8} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn--block" type="submit" disabled={busy}>Создать аккаунт</button>
      </form>
      <p className="small">Уже есть аккаунт? <Link className="link" to="/login" state={state}>Войти</Link></p>
    </section>
  );
}
