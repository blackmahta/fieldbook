import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { getMe, getToken, login as apiLogin, register as apiRegister, setToken } from '../api/api.js';

const AuthContext = createContext(null);

// Хранит текущего пользователя для всего сайта.
// При загрузке страницы проверяет сохранённый токен через /auth/me.
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(getToken()));

  useEffect(() => {
    if (!getToken()) return;
    getMe()
      .then(setUser)
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, []);

  const finish = useCallback((data) => {
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const value = useMemo(() => ({
    user,
    loading,
    login: async (creds) => finish(await apiLogin(creds)),
    register: async (info) => finish(await apiRegister(info)),
    logout: () => { setToken(null); setUser(null); },
    expire: () => setUser(null), // токен устарел: сервер ответил 401
  }), [user, loading, finish]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  return useContext(AuthContext);
}
