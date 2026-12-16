import { Routes, Route } from 'react-router-dom';
import MainLayout from './layouts/MainLayout.jsx';
import HomePage from './pages/HomePage.jsx';
import FieldsPage from './pages/FieldsPage.jsx';
import FieldDetailsPage from './pages/FieldDetailsPage.jsx';
import FieldFormPage from './pages/FieldFormPage.jsx';
import BookingPage from './pages/BookingPage.jsx';
import BookingSuccessPage from './pages/BookingSuccessPage.jsx';
import GamesPage from './pages/GamesPage.jsx';
import GameDetailsPage from './pages/GameDetailsPage.jsx';
import GameFormPage from './pages/GameFormPage.jsx';
import MyBookingsPage from './pages/MyBookingsPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

// Все маршруты сайта в одном месте.
// MainLayout — общая обёртка (шапка + подвал), страницы рендерятся внутри неё.
export default function App() {
  return (
    <Routes>
      <Route element={<MainLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/fields" element={<FieldsPage />} />
        <Route path="/fields/new" element={<FieldFormPage />} />
        <Route path="/fields/:id" element={<FieldDetailsPage />} />
        <Route path="/fields/:id/edit" element={<FieldFormPage />} />
        <Route path="/fields/:id/book" element={<BookingPage />} />
        <Route path="/booking/success" element={<BookingSuccessPage />} />
        <Route path="/games" element={<GamesPage />} />
        <Route path="/games/new" element={<GameFormPage />} />
        <Route path="/games/:id" element={<GameDetailsPage />} />
        <Route path="/my-bookings" element={<MyBookingsPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
