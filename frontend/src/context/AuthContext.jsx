import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api/client';
import { closeSocket, reconnectSocket } from '../api/socket';
import { STORAGE_KEY as ASSISTANT_STORAGE_KEY } from '../components/assistant/assistantBrain';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Vừa bấm Đăng xuất thì ProtectedRoute không nhớ trang đang mở, để người đăng nhập sau không bị đưa vào đó
  const [loggedOut, setLoggedOut] = useState(false);
  const clearLoggedOut = useCallback(() => setLoggedOut(false), []);

  // Cookie HttpOnly nên JS không biết có đang đăng nhập không: cứ hỏi server, 401 (sau khi thử refresh) là chưa
  useEffect(() => {
    api
      .get('/users/me')
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email, password, captchaToken) => {
    const data = await api.post('/auth/login', { email, password, captchaToken });
    reconnectSocket();
    setLoggedOut(false);
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(async ({ name, email, password, role, captchaToken }) => {
    const data = await api.post('/auth/register', { name, email, password, role, captchaToken });
    reconnectSocket();
    setLoggedOut(false);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(() => {
    closeSocket();
    // Chỉ server xoá được cookie HttpOnly. Không chờ để nút đăng xuất phản hồi ngay
    api.post('/auth/logout').catch(() => {});
    try {
      sessionStorage.removeItem(ASSISTANT_STORAGE_KEY);
    } catch {
      // storage bị chặn thì cũng không có gì để xoá
    }
    setLoggedOut(true);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, loggedOut, clearLoggedOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải dùng trong AuthProvider');
  return ctx;
}
