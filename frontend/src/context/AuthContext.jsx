import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, clearTokens, getTokens, setTokens } from '../api/client';
import { closeSocket } from '../api/socket';
import { STORAGE_KEY as ASSISTANT_STORAGE_KEY } from '../components/assistant/assistantBrain';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const { accessToken } = getTokens();
    if (!accessToken) {
      setLoading(false);
      return;
    }
    api
      .get('/users/me')
      .then(setUser)
      .catch(() => {
        clearTokens();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email, password, captchaToken) => {
    const data = await api.post('/auth/login', { email, password, captchaToken });
    setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(async ({ name, email, password, role, captchaToken }) => {
    const data = await api.post('/auth/register', { name, email, password, role, captchaToken });
    setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(() => {
    closeSocket();
    clearTokens();
    try {
      sessionStorage.removeItem(ASSISTANT_STORAGE_KEY);
    } catch {
      // storage bị chặn thì cũng không có gì để xoá
    }
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải dùng trong AuthProvider');
  return ctx;
}
