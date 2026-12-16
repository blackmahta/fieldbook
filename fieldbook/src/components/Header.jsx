import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate('/');
  }

  return (
    <header className="header">
      <div className="container header__inner">
        <Link to="/" className="logo">
          <span className="logo__ball" aria-hidden="true">⚽</span> FieldBook
        </Link>
        <nav className="nav">
          <NavLink to="/fields">Поля</NavLink>
          <NavLink to="/games">Игры</NavLink>
          <NavLink to="/my-bookings">Мои брони</NavLink>
          {(user?.role === 'owner' || user?.role === 'admin') && <NavLink to="/fields/new">Добавить поле</NavLink>}
          {user ? (
            <span className="nav__auth">
              <span className="nav__user">{user.fullName}</span>
              <span className="nav__dot" aria-hidden="true">·</span>
              <button className="link-btn" onClick={handleLogout}>Выйти</button>
            </span>
          ) : (
            <NavLink to="/login" className="nav__login">Войти</NavLink>
          )}
        </nav>
      </div>
    </header>
  );
}
