import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, apiRequest, forgetOldSession, isSessionGone, onSessionGone, SESSION_TIMEOUT_MS } from '../api/client';
import { closeSocket, reconnectSocket } from '../api/socket';
import { STORAGE_KEY as ASSISTANT_STORAGE_KEY } from '../components/assistant/assistantBrain';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null); // chưa hỏi được server nên chưa biết có đăng nhập không
  // Vừa bấm Đăng xuất thì ProtectedRoute không nhớ trang đang mở, để người đăng nhập sau không bị đưa vào đó
  const [loggedOut, setLoggedOut] = useState(false);
  const clearLoggedOut = useCallback(() => setLoggedOut(false), []);

  const turn = useRef(0); // đăng nhập/đăng xuất tăng số này: /users/me về muộn thì bỏ, không đè người vừa đăng nhập
  // Cookie HttpOnly nên JS không biết có đang đăng nhập không: cứ hỏi server, 401 (sau khi thử refresh) là chưa
  const checkSession = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const me = await apiRequest('/users/me', { method: 'GET', timeoutMs: SESSION_TIMEOUT_MS });
      if (mine !== turn.current) return;
      setUser(me);
      setAuthError(null);
    } catch (err) {
      if (mine !== turn.current) return;
      if (isSessionGone(err)) {
        setUser(null);
        setAuthError(null);
      } else {
        setAuthError(err);
      }
    } finally {
      if (mine === turn.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  // Phiên hết hạn hoặc tài khoản bị khoá giữa lúc đang dùng: ProtectedRoute thấy hết user thì đưa về /login
  useEffect(
    () =>
      onSessionGone(() => {
        setUser(null);
        setAuthError(null);
      }),
    [],
  );

  const login = useCallback(async (email, password, captchaToken) => {
    const data = await api.post('/auth/login', { email, password, captchaToken });
    turn.current += 1;
    forgetOldSession();
    reconnectSocket();
    setLoggedOut(false);
    setAuthError(null);
    setLoading(false);
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(async ({ name, email, password, role, captchaToken }) => {
    const data = await api.post('/auth/register', { name, email, password, role, captchaToken });
    turn.current += 1;
    forgetOldSession();
    reconnectSocket();
    setLoggedOut(false);
    setAuthError(null);
    setLoading(false);
    setUser(data.user);
    return data.user;
  }, []);

  const updateProfile = useCallback(async (id, fields) => {
    const updated = await api.patch(`/users/${id}`, fields);
    setUser(updated);
    return updated;
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    await api.patch('/users/me/password', { currentPassword, newPassword });
    reconnectSocket(); // server đóng mọi kết nối cũ, nối lại ngay bằng cookie mới
  }, []);

  const logout = useCallback(() => {
    turn.current += 1;
    closeSocket();
    // Chỉ server xoá được cookie HttpOnly. Không chờ để nút đăng xuất phản hồi ngay
    api.post('/auth/logout').catch(() => {});
    try {
      sessionStorage.removeItem(ASSISTANT_STORAGE_KEY);
    } catch {
      // storage bị chặn thì cũng không có gì để xoá
    }
    setLoggedOut(true);
    setAuthError(null);
    setLoading(false);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user, loading, authError, checkSession, login, register, updateProfile, changePassword, logout, loggedOut, clearLoggedOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải dùng trong AuthProvider');
  return ctx;
}
