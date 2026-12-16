import { Outlet, useLocation } from 'react-router-dom';
import Header from '../components/Header.jsx';
import ChatWidget from '../components/ChatWidget.jsx';
import Footer from '../components/Footer.jsx';

export default function MainLayout() {
  const { pathname } = useLocation();
  return (
    <div className="app">
      <Header />
      <main className="container">
        {/* key заставляет страницу плавно появляться при каждом переходе */}
        <div className="page" key={pathname}>
          <Outlet />
        </div>
      </main>
      <Footer />
      {/* Живёт в общей обёртке: история диалога сохраняется при переходах между страницами */}
      <ChatWidget />
    </div>
  );
}
