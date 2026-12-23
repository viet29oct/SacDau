const API_URL = import.meta.env.VITE_API_URL;

export class ApiError extends Error {
  constructor(code, message, details, status) {
    super(message);
    this.code = code;
    this.details = details;
    this.status = status; // undefined khi mất mạng hoặc quá giờ
  }
}

// Mất mạng, quá giờ, 5xx, 429 là chưa biết, không được coi là đã đăng xuất
export const isSessionGone = (err) => [401, 403, 404].includes(err?.status);

export const SESSION_TIMEOUT_MS = 10000;

// Token nằm trong cookie HttpOnly do backend đặt, JS không đọc được (docs/contracts.md mục 4).
// Bản cũ lưu token ở localStorage: xoá đi trên máy đã từng đăng nhập.
try {
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
} catch {
  // storage bị chặn thì cũng không còn gì để xoá
}

// socket.js nghe để kết nối lại WebSocket, handshake mới mang cookie mới
const sessionListeners = new Set();

export function onSessionRefresh(listener) {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

// Refresh trả 401: phiên hết hẳn. AuthContext nghe để đưa về /login, socket.js nghe để nối lại như khách
const goneListeners = new Set();

export function onSessionGone(listener) {
  goneListeners.add(listener);
  return () => goneListeners.delete(listener);
}

async function rawRequest(path, { timeoutMs, ...options }) {
  const headers = { 'Content-Type': 'application/json', ...options.headers };

  let res;
  try {
    // API ở domain khác (api.*): phải include thì trình duyệt mới gửi và nhận cookie
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
      credentials: 'include',
      ...(timeoutMs && { signal: AbortSignal.timeout(timeoutMs) }),
    });
  } catch {
    // fetch chỉ ném lỗi khi không tới được server (server tắt, mất mạng, bị chặn CORS) hoặc quá timeoutMs
    throw new ApiError('NETWORK_ERROR', 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại sau ít phút.');
  }
  const body = await res.json().catch(() => null);

  // 401 thì vẫn trả về dù body hỏng, để nơi gọi còn refresh
  if (!body && res.status !== 401) {
    throw new ApiError('INTERNAL_ERROR', 'Không đọc được phản hồi từ server', undefined, res.status);
  }
  return { ok: res.ok, status: res.status, body };
}

// Nhiều request cùng gặp 401 (vd trang gọi 3 API một lúc) thì chỉ refresh một lần
let refreshing = null;
let gone = null; // { err, at }: lần refresh gần nhất bị từ chối

export function refreshSession() {
  if (refreshing) return refreshing;
  const mine = rawRequest('/auth/refresh', { method: 'POST', timeoutMs: SESSION_TIMEOUT_MS })
    .then(({ ok, status, body }) => {
      if (!ok || !body.success) {
        const [code, message] = status === 401
          ? ['UNAUTHORIZED', 'Phiên đăng nhập đã hết hạn']
          : ['INTERNAL_ERROR', 'Có lỗi xảy ra'];
        throw new ApiError(body?.error?.code ?? code, body?.error?.message ?? message, body?.error?.details, status);
      }
      for (const listener of sessionListeners) listener();
    })
    .catch((err) => {
      // refreshing đã khác thì đây là phiên cũ, người dùng vừa đăng nhập lại rồi
      if (refreshing === mine && isSessionGone(err)) {
        gone = { err, at: performance.now() };
        for (const listener of goneListeners) listener();
      }
      throw err;
    })
    .finally(() => {
      if (refreshing === mine) refreshing = null;
    });
  refreshing = mine;
  return mine;
}

// Gọi khi vừa đăng nhập: kết quả refresh của phiên trước không còn giá trị
export function forgetOldSession() {
  refreshing = null;
  gone = null;
}

export async function apiRequest(path, options = {}, { retry = true } = {}) {
  const sentAt = performance.now();
  const { ok, status, body } = await rawRequest(path, options);

  if (ok && body.success) return body.data;

  // /auth/* trả 401 nghĩa là sai mật khẩu hoặc refresh hỏng, refresh nữa cũng vô ích
  if (status === 401 && retry && !path.startsWith('/auth/')) {
    // Gửi từ trước lúc refresh bị từ chối, giờ mới về: hỏi lại cũng chỉ nhận thêm một 401
    if (gone && gone.at > sentAt) throw gone.err;
    await refreshSession();
    return apiRequest(path, options, { retry: false });
  }

  throw new ApiError(
    body?.error?.code ?? 'INTERNAL_ERROR',
    body?.error?.message ?? 'Có lỗi xảy ra',
    body?.error?.details,
    status,
  );
}

export const api = {
  get: (path) => apiRequest(path, { method: 'GET' }),
  post: (path, data) => apiRequest(path, { method: 'POST', body: JSON.stringify(data) }),
  patch: (path, data) => apiRequest(path, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (path) => apiRequest(path, { method: 'DELETE' }),
};
