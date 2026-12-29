const { WebSocketServer } = require('ws');
const { query } = require('../db');
const { logger } = require('../logger');
const { verifyAccessToken } = require('./token');
const { ACCESS_COOKIE, readCookie } = require('./authCookies');
const { isTrustedOrigin } = require('../middleware/originCheck');

// Kênh công khai: chỉ port:update (trạng thái thiết bị, không có dữ liệu người dùng).
// Kênh có xác thực -> nhận session:update/alert của riêng mình (tài xế của phiên, quản lý trạm, admin).
// Trình duyệt xác thực bằng cookie lúc handshake, script/test gửi {type:'auth', token}. Xem docs/contracts.md mục 1b.
let wss;

const send = (socket, event, payload) => {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ event, payload }));
};

const authenticate = async (socket, token) => {
  try {
    const payload = verifyAccessToken(token);
    const { rows } = await query('SELECT id, role, is_active, token_version FROM users WHERE id = $1', [Number(payload.sub)]);
    const user = rows[0];
    if (!user || !user.is_active || user.token_version !== payload.ver) throw new Error('inactive');
    socket.user = { id: user.id, role: user.role };
    send(socket, 'auth:ok', { userId: user.id, role: user.role });
  } catch {
    socket.close(4401, 'unauthorized');
  }
};

const attachWebSocketServer = (httpServer) => {
  wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 4096 });
  wss.on('connection', (socket, req) => {
    socket.user = null;
    // Kiểm Origin để trang lạ không mở được socket bằng cookie của người dùng (cross-site WebSocket hijacking).
    // Origin lạ vẫn kết nối được kênh công khai, chỉ không được xác thực.
    const cookieToken = readCookie(req, ACCESS_COOKIE);
    if (cookieToken && isTrustedOrigin(req.headers.origin)) authenticate(socket, cookieToken);
    socket.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (message?.type === 'auth' && typeof message.token === 'string') {
        authenticate(socket, message.token);
      }
    });
    socket.on('error', (err) => logger.warn({ err }, 'WebSocket lỗi'));
  });
  return wss;
};

// Phát tới mọi client (chỉ dùng cho dữ liệu công khai)
const broadcast = (event, payload) => {
  if (!wss) return;
  for (const client of wss.clients) send(client, event, payload);
};

// Gửi tới các socket đã xác thực của đúng những user này (+ mọi admin nếu includeAdmins)
const sendToUsers = (userIds, event, payload, { includeAdmins = false } = {}) => {
  if (!wss) return;
  const ids = new Set(userIds);
  for (const client of wss.clients) {
    const user = client.user;
    if (user && (ids.has(user.id) || (includeAdmins && user.role === 'admin'))) send(client, event, payload);
  }
};

// Admin khoá tài khoản hoặc đổi mật khẩu: socket đã xác thực trước đó không tự hết hạn, phải đóng tay.
// Mặc định 4401 như token hỏng; trình duyệt refresh sẽ bị 401 vì tài khoản đã khoá.
// Đổi mật khẩu dùng RECONNECT_CODE: máy vừa đổi mà nhận 4401 thì có thể refresh bằng cookie cũ trước khi
// cookie mới về tới và bị đăng xuất oan. Mã khác 4401 chỉ khiến trình duyệt nối lại sau vài giây.
const RECONNECT_CODE = 4000;
const disconnectUser = (userId, code = 4401) => {
  if (!wss) return;
  for (const client of wss.clients) {
    if (client.user?.id === userId) {
      client.user = null;
      client.close(code, code === 4401 ? 'unauthorized' : 'reconnect');
    }
  }
};

module.exports = { attachWebSocketServer, broadcast, sendToUsers, disconnectUser, RECONNECT_CODE };
