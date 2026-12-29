const http = require('http');
const WebSocket = require('ws');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { attachWebSocketServer } = require('../src/services/websocket');
const engine = require('../src/services/sessionEngine');
const { frontendOrigins } = require('../src/config/frontendOrigins');
const { createAdmin, createStationWithPort, insertSession, registerUser, resetDb } = require('./helpers');

// Chạy server HTTP + WebSocket thật trên cổng ngẫu nhiên: kiểm tra session:update chỉ tới đúng người
// (tài xế của phiên, quản lý trạm, admin) và kênh công khai chỉ có port:update.
let server;
let url;
const sockets = [];

beforeAll(async () => {
  server = http.createServer(app);
  attachWebSocketServer(server);
  await new Promise((resolve) => server.listen(0, resolve));
  url = `ws://localhost:${server.address().port}/ws`;
});
beforeEach(resetDb);
afterEach(() => {
  while (sockets.length) sockets.pop().terminate();
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

// Mở socket, (tuỳ chọn) xác thực, gom mọi message nhận được
const connect = async (token) => {
  const socket = new WebSocket(url);
  sockets.push(socket);
  const messages = [];
  socket.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  if (token) {
    socket.send(JSON.stringify({ type: 'auth', token }));
    await waitFor(() => messages.some((m) => m.event === 'auth:ok'));
  }
  return { socket, messages };
};

const waitFor = async (predicate, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor: hết thời gian chờ');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

const events = (client, name) => client.messages.filter((m) => m.event === name);

it('session:update chỉ tới tài xế của phiên, quản lý trạm, admin; khách vãng lai chỉ thấy port:update', async () => {
  const { portId, owner } = await createStationWithPort();
  const driver = await registerUser();
  const other = await registerUser({ email: 'b@example.com' });
  const admin = await createAdmin();
  const session = await insertSession({ portId, userId: driver.user.id, state: 'starting' });

  const anonymous = await connect();
  const driverWs = await connect(driver.accessToken);
  const otherWs = await connect(other.accessToken);
  const ownerWs = await connect(owner.accessToken);
  const adminWs = await connect(admin.accessToken);

  await engine.handleMessage('stations/ST01/status', {
    stationId: 'ST01',
    portId: 1,
    status: 'charging',
    sessionId: session.id,
    powerKw: 7,
    energyKwh: 0,
  });

  await waitFor(() => events(driverWs, 'session:update').length && events(ownerWs, 'session:update').length);
  await waitFor(() => events(adminWs, 'session:update').length);
  expect(events(driverWs, 'session:update')[0].payload).toMatchObject({ userId: driver.user.id, id: session.id });

  await waitFor(() => events(anonymous, 'port:update').length);
  expect(events(anonymous, 'port:update')[0].payload).toEqual({
    stationId: 'ST01',
    portId,
    status: 'charging',
    serviceStatus: 'in_service',
    powerKw: 7,
    online: true,
    recordedAt: expect.any(String),
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(events(anonymous, 'session:update')).toHaveLength(0);
  expect(events(otherWs, 'session:update')).toHaveLength(0);
});

it('bản tin charging với sessionId lạ -> alert unexpected_charging tới quản lý trạm, không tới tài xế khác', async () => {
  const { owner } = await createStationWithPort();
  const driver = await registerUser();
  const ownerWs = await connect(owner.accessToken);
  const driverWs = await connect(driver.accessToken);

  await engine.handleMessage('stations/ST01/status', {
    stationId: 'ST01',
    portId: 1,
    status: 'charging',
    sessionId: 999,
    powerKw: 7,
    energyKwh: 0,
  });
  await waitFor(() => events(ownerWs, 'alert').length);
  expect(events(ownerWs, 'alert')[0].payload).toMatchObject({ type: 'unexpected_charging', stationId: 'ST01' });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(events(driverWs, 'alert')).toHaveLength(0);
});

it('trừ tiền điện -> wallet:update chỉ tới chính tài xế', async () => {
  const { portId, owner } = await createStationWithPort();
  const driver = await registerUser();
  const other = await registerUser({ email: 'b@example.com' });
  const session = await insertSession({ portId, userId: driver.user.id, state: 'charging', energyKwh: 2 });
  const driverWs = await connect(driver.accessToken);
  const otherWs = await connect(other.accessToken);
  const ownerWs = await connect(owner.accessToken);

  await engine.handleMessage('stations/ST01/status', {
    stationId: 'ST01',
    portId: 1,
    status: 'finished',
    sessionId: session.id,
    stopReason: 'energy_limit',
    powerKw: 0,
    energyKwh: 2,
  });
  await waitFor(() => events(driverWs, 'wallet:update').length);
  expect(events(driverWs, 'wallet:update')[0].payload).toMatchObject({
    balance: -8400,
    transaction: { type: 'charge', amount: -8400, sessionId: session.id },
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(events(otherWs, 'wallet:update')).toHaveLength(0);
  expect(events(ownerWs, 'wallet:update')).toHaveLength(0);
});

it('token sai -> server đóng kết nối (4401)', async () => {
  const { socket } = await connect();
  const closed = new Promise((resolve) => socket.once('close', (code) => resolve(code)));
  socket.send(JSON.stringify({ type: 'auth', token: 'token-rac' }));
  expect(await closed).toBe(4401);
});

it('admin khoá tài khoản -> socket đã xác thực của người đó bị đóng 4401, người khác không bị', async () => {
  const driver = await registerUser();
  const other = await registerUser({ email: 'b@example.com' });
  const admin = await createAdmin();
  const driverWs = await connect(driver.accessToken);
  const otherWs = await connect(other.accessToken);
  const closed = new Promise((resolve) => driverWs.socket.once('close', (code) => resolve(code)));

  const res = await request(app)
    .patch(`/users/${driver.user.id}/status`)
    .set('Authorization', `Bearer ${admin.accessToken}`)
    .send({ isActive: false });
  expect(res.status).toBe(200);
  expect(await closed).toBe(4401);
  expect(otherWs.socket.readyState).toBe(WebSocket.OPEN);
});

it('đổi mật khẩu -> socket cũ bị đóng 4000, nối lại bằng token cũ thì 4401', async () => {
  const driver = await registerUser();
  const before = await connect(driver.accessToken);
  const closed = new Promise((resolve) => before.socket.once('close', (code) => resolve(code)));
  const res = await request(app)
    .patch('/users/me/password')
    .set('Authorization', `Bearer ${driver.accessToken}`)
    .send({ currentPassword: 'matkhau123', newPassword: 'matkhaumoi456' });
  expect(res.status).toBe(200);
  expect(await closed).toBe(4000);

  const { socket } = await connect();
  const rejected = new Promise((resolve) => socket.once('close', (code) => resolve(code)));
  socket.send(JSON.stringify({ type: 'auth', token: driver.accessToken }));
  expect(await rejected).toBe(4401);
});

describe('trình duyệt xác thực bằng cookie lúc handshake', () => {
  // Mở socket kèm header như trình duyệt gửi, không gửi message auth
  const openWithCookie = (cookie, origin) => {
    const socket = new WebSocket(url, { headers: { Cookie: cookie, Origin: origin } });
    sockets.push(socket);
    const messages = [];
    socket.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    return { socket, messages };
  };

  it('cookie hợp lệ từ frontend -> auth:ok, không cần gửi token', async () => {
    const driver = await registerUser();
    const client = openWithCookie(`sd_access=${driver.accessToken}`, frontendOrigins()[0]);
    await waitFor(() => events(client, 'auth:ok').length);
    expect(events(client, 'auth:ok')[0].payload).toEqual({ userId: driver.user.id, role: 'driver' });
  });

  it('cookie hợp lệ nhưng Origin lạ -> chỉ là kết nối công khai (chống cross-site WebSocket hijacking)', async () => {
    const driver = await registerUser();
    const client = openWithCookie(`sd_access=${driver.accessToken}`, 'https://trang-la.example');
    await new Promise((resolve) => client.socket.once('open', resolve));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(events(client, 'auth:ok')).toHaveLength(0);
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
  });

  it('cookie hết hạn -> đóng 4401 để trình duyệt refresh rồi kết nối lại', async () => {
    const client = openWithCookie('sd_access=token-rac', frontendOrigins()[0]);
    const code = await new Promise((resolve) => client.socket.once('close', resolve));
    expect(code).toBe(4401);
  });
});
