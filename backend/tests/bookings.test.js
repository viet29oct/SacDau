const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const publisher = require('../src/services/mqttPublisher');
const notify = require('../src/services/notify');
const { applyTransaction } = require('../src/services/wallet');
const { expireHolds, resendReserves } = require('../src/services/bookingJobs');
const {
  createAdmin,
  createOwner,
  createStationWithPort,
  insertBooking,
  insertSession,
  registerUser,
  resetDb,
} = require('./helpers');

let publishSpy;
beforeEach(async () => {
  await resetDb();
  // Lệnh xuống mạch không gửi thật, chỉ ghi nhận lời gọi
  publishSpy = jest.spyOn(publisher, 'publish').mockReturnValue(true);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await resetDb();
  await pool.end();
});

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const setBalance = (userId, amount) =>
  withTransaction((client) => applyTransaction(client, { userId, type: 'adjustment', amount }));
const driverWith = async (balance, email = 'a@example.com') => {
  const driver = await registerUser({ email });
  if (balance) await setBalance(driver.user.id, balance);
  return driver;
};
const hold = (token, portId) => request(app).post('/bookings').set(auth(token)).send({ portId });
const cancel = (token, id, body) => request(app).patch(`/bookings/${id}/cancel`).set(auth(token)).send(body);
const portByCode = async (code) => (await request(app).get(`/ports/by-code/${code}`)).body.data.port;
const bookingRow = async (id) => (await pool.query('SELECT * FROM bookings WHERE id = $1', [id])).rows[0];
// Đọc payload như lúc ra MQTT: field undefined không có trong JSON
const sent = (action) =>
  publishSpy.mock.calls
    .map(([topic, payload]) => ({ topic, payload: JSON.parse(JSON.stringify(payload)) }))
    .filter((c) => c.payload.action === action);
const expectError = (res, status, code) => {
  expect(res.status).toBe(status);
  expect(res.body.error.code).toBe(code);
};

describe('POST /bookings — giữ trụ', () => {
  it('giữ cổng trống -> 201, 30 phút, gửi lệnh reserve', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    const res = await hold(driver.accessToken, portId);

    expect(res.status).toBe(201);
    const booking = res.body.data;
    expect(booking).toMatchObject({ status: 'confirmed', portCode: 'ST01-1', portId, userId: driver.user.id });
    expect(new Date(booking.endTime) - new Date(booking.startTime)).toBe(1800000);
    const commands = sent('reserve');
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({ topic: 'stations/ST01/cmd', payload: { action: 'reserve', portId: 1 } });
    expect(commands[0].payload).not.toHaveProperty('sessionId');
  });

  it('cổng không tồn tại -> 404; portId sai kiểu -> 400', async () => {
    const driver = await driverWith(50000);
    expectError(await hold(driver.accessToken, 999999), 404, 'NOT_FOUND');
    expectError(await hold(driver.accessToken, 'abc'), 400, 'VALIDATION_ERROR');
  });

  it('trạm ngừng hoạt động -> STATION_NOT_OPERATIONAL', async () => {
    const { stationId, portId } = await createStationWithPort();
    await pool.query('UPDATE stations SET is_active = false WHERE id = $1', [stationId]);
    const driver = await driverWith(50000);
    expectError(await hold(driver.accessToken, portId), 409, 'STATION_NOT_OPERATIONAL');
  });

  it('cổng bảo trì, đã cắm súng, lỗi, mất kết nối, đang có phiên -> PORT_UNAVAILABLE', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 5 });
    await pool.query("UPDATE ports SET service_status = 'maintenance' WHERE id = $1", [portIds[0]]);
    await pool.query("UPDATE ports SET status = 'plugged' WHERE id = $1", [portIds[1]]);
    await pool.query("UPDATE ports SET status = 'fault' WHERE id = $1", [portIds[2]]);
    await pool.query('UPDATE ports SET last_seen_at = NULL WHERE id = $1', [portIds[3]]);
    const other = await driverWith(0, 'b@example.com');
    await insertSession({ portId: portIds[4], userId: other.user.id });
    const driver = await driverWith(50000);
    for (const portId of portIds) {
      expectError(await hold(driver.accessToken, portId), 409, 'PORT_UNAVAILABLE');
    }
  });

  it('cổng người khác đang giữ -> BOOKING_CONFLICT', async () => {
    const { portId } = await createStationWithPort();
    const other = await driverWith(0, 'b@example.com');
    await insertBooking({ userId: other.user.id, portId });
    const driver = await driverWith(50000);
    expectError(await hold(driver.accessToken, portId), 409, 'BOOKING_CONFLICT');
  });

  it('đang có phiên sạc -> SESSION_ACTION_NOT_ALLOWED kèm sessionId', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    const session = await insertSession({ portId: portIds[0], userId: driver.user.id, state: 'charging' });
    const res = await hold(driver.accessToken, portIds[1]);
    expectError(res, 409, 'SESSION_ACTION_NOT_ALLOWED');
    expect(res.body.error.details).toEqual({ sessionId: session.id });
  });

  it('đang giữ trụ khác -> BOOKING_LIMIT_REACHED kèm bookingId', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    const existing = await insertBooking({ userId: driver.user.id, portId: portIds[0] });
    const res = await hold(driver.accessToken, portIds[1]);
    expectError(res, 409, 'BOOKING_LIMIT_REACHED');
    expect(res.body.error.details).toEqual({ bookingId: existing.id });
  });

  it('để hết giờ 3 lượt (90 phút) trong 24 giờ -> BOOKING_LIMIT_REACHED; 2 lượt thì vẫn giữ được', async () => {
    const { portId } = await createStationWithPort();
    const three = await driverWith(50000);
    for (const startOffsetMin of [-100, -200, -300]) {
      await insertBooking({ userId: three.user.id, portId, startOffsetMin, status: 'no_show' });
    }
    const two = await driverWith(50000, 'b@example.com');
    for (const startOffsetMin of [-100, -200]) {
      await insertBooking({ userId: two.user.id, portId, startOffsetMin, status: 'no_show' });
    }
    expectError(await hold(three.accessToken, portId), 409, 'BOOKING_LIMIT_REACHED');
    expect((await hold(two.accessToken, portId)).status).toBe(201);
  });

  it('huỷ ở phút 29 rồi giữ lại nhiều lần -> đủ 90 phút thì chặn, nhưng vẫn bắt đầu sạc được', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    const cancelled = async (startOffsetMin, heldMin, cancelledBy = driver.user.id) => {
      const row = await insertBooking({ userId: driver.user.id, portId, startOffsetMin, status: 'cancelled' });
      await pool.query(
        'UPDATE bookings SET cancelled_by = $2, cancelled_at = start_time + make_interval(mins => $3) WHERE id = $1',
        [row.id, cancelledBy, heldMin],
      );
    };
    for (const startOffsetMin of [-400, -300, -200]) await cancelled(startOffsetMin, 29);
    // Hệ thống huỷ thì không tính
    await cancelled(-100, 30, null);
    const again = await hold(driver.accessToken, portId);
    expect(again.status).toBe(201);
    await pool.query("UPDATE bookings SET start_time = now() - interval '4 minutes' WHERE id = $1", [again.body.data.id]);
    expect((await cancel(driver.accessToken, again.body.data.id)).status).toBe(200);

    const blocked = await hold(driver.accessToken, portId);
    expectError(blocked, 409, 'BOOKING_LIMIT_REACHED');
    expect(blocked.body.error.message).toContain('90 phút');
    const res = await request(app).post('/sessions').set(auth(driver.accessToken)).send({ portCode: 'ST01-1' });
    expect(res.status).toBe(201);
  });

  it('lượt hết hạn cũ hơn 24 giờ không tính', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    for (let i = 0; i < 3; i += 1) {
      await insertBooking({ userId: driver.user.id, portId, startOffsetMin: -1600, status: 'no_show' });
    }
    expect((await hold(driver.accessToken, portId)).status).toBe(201);
  });

  it('ví dưới 20.000đ -> INSUFFICIENT_BALANCE kèm minTopup', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(5000);
    const res = await hold(driver.accessToken, portId);
    expectError(res, 409, 'INSUFFICIENT_BALANCE');
    expect(res.body.error.details).toEqual({ balance: 5000, minBalance: 20000, minTopup: 20000 });
  });

  it('2 người giữ cùng cổng cùng lúc -> đúng 1 người được', async () => {
    const { portId } = await createStationWithPort();
    const a = await driverWith(50000);
    const b = await driverWith(50000, 'b@example.com');
    const results = await Promise.all([hold(a.accessToken, portId), hold(b.accessToken, portId)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expectError(results.find((r) => r.status === 409), 409, 'BOOKING_CONFLICT');
  });

  it('1 người giữ 2 cổng cùng lúc -> đúng 1 cổng được', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    const results = await Promise.all(portIds.map((id) => hold(driver.accessToken, id)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expectError(results.find((r) => r.status === 409), 409, 'BOOKING_LIMIT_REACHED');
  });

  it('chủ trạm, admin -> 403; chưa đăng nhập -> 401', async () => {
    const { portId, owner } = await createStationWithPort();
    const admin = await createAdmin();
    expectError(await hold(owner.accessToken, portId), 403, 'FORBIDDEN');
    expectError(await hold(admin.accessToken, portId), 403, 'FORBIDDEN');
    expectError(await request(app).post('/bookings').send({ portId }), 401, 'UNAUTHORIZED');
  });

  it('/ports/by-code trả reservedUntil, không lộ người giữ', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    const res = await hold(driver.accessToken, portId);
    const port = await portByCode('ST01-1');
    expect(port.reservedUntil).toBe(res.body.data.endTime);
    expect(JSON.stringify(port)).not.toContain('userId');
  });
});

describe('GET /bookings/me, PATCH /bookings/:id/cancel', () => {
  it('GET /bookings/me chỉ trả lượt của mình, mới nhất trước', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(0);
    const other = await driverWith(0, 'b@example.com');
    const old = await insertBooking({
      userId: driver.user.id,
      portId: portIds[0],
      startOffsetMin: -100,
      status: 'completed',
    });
    await insertBooking({ userId: other.user.id, portId: portIds[1] });
    const latest = await insertBooking({ userId: driver.user.id, portId: portIds[0] });

    const res = await request(app).get('/bookings/me').set(auth(driver.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.map((b) => b.id)).toEqual([latest.id, old.id]);
  });

  it('người giữ huỷ -> cancelled, gửi release, cổng hết giữ; người khác giữ lại được ngay', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    const other = await driverWith(50000, 'b@example.com');
    const booking = (await hold(driver.accessToken, portId)).body.data;

    const res = await cancel(driver.accessToken, booking.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: booking.id, status: 'cancelled', cancelReason: null });
    const commands = sent('release');
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({ topic: 'stations/ST01/cmd', payload: { portId: 1 } });
    expect((await portByCode('ST01-1')).reservedUntil).toBeNull();
    expect((await hold(other.accessToken, portId)).status).toBe(201);
  });

  it('huỷ lượt của người khác -> 403; đối tác của trạm và admin huỷ được', async () => {
    const { portIds, owner } = await createStationWithPort({ portsCount: 2 });
    const a = await driverWith(0);
    const b = await driverWith(0, 'b@example.com');
    const admin = await createAdmin();
    const otherOwner = await createOwner({ email: 'other-owner@example.com' });
    const first = await insertBooking({ userId: a.user.id, portId: portIds[0] });
    const second = await insertBooking({ userId: b.user.id, portId: portIds[1] });

    expectError(await cancel(b.accessToken, first.id), 403, 'FORBIDDEN');
    expectError(await cancel(otherOwner.accessToken, first.id), 403, 'FORBIDDEN');
    expect((await bookingRow(first.id)).status).toBe('confirmed');

    const byOwner = await cancel(owner.accessToken, first.id, { reason: 'Sửa trụ' });
    expect(byOwner.status).toBe(200);
    expect(byOwner.body.data).toMatchObject({ status: 'cancelled', cancelReason: 'Sửa trụ' });
    expect((await bookingRow(first.id)).cancelled_by).toBe(owner.user.id);
    expect((await cancel(admin.accessToken, second.id)).body.data.status).toBe('cancelled');
  });

  it('huỷ lượt đã kết thúc hoặc đã quá giờ -> 400 BOOKING_CANCEL_NOT_ALLOWED', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(0);
    const userId = driver.user.id;
    const done = await insertBooking({ userId, portId, startOffsetMin: -100, status: 'completed' });
    const overdue = await insertBooking({ userId, portId, startOffsetMin: -31 });
    for (const { id } of [done, overdue]) {
      expectError(await cancel(driver.accessToken, id), 400, 'BOOKING_CANCEL_NOT_ALLOWED');
    }
    expect(publishSpy).not.toHaveBeenCalled();
  });
});

describe('expireHolds', () => {
  let holdSpy;
  beforeEach(() => {
    holdSpy = jest.spyOn(notify, 'portHoldChanged');
  });

  it('expireHolds: quá giờ -> no_show, gửi release, phát port:hold null', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(0);
    const booking = await insertBooking({ userId: driver.user.id, portId, startOffsetMin: -31 });

    expect(await expireHolds()).toEqual({ expired: [booking.id], cancelled: [] });
    expect(await bookingRow(booking.id)).toMatchObject({ status: 'no_show', cancel_reason: 'Hết giờ giữ trụ' });
    expect(sent('release')).toHaveLength(1);
    expect(holdSpy).toHaveBeenCalledWith({ stationCode: 'ST01', portId, reservedUntil: null });
  });

  it('expireHolds: trụ mất kết nối lúc hết giờ -> cancelled, không tính phút giữ', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    const userId = driver.user.id;
    for (const startOffsetMin of [-100, -200]) {
      await insertBooking({ userId, portId, startOffsetMin, status: 'no_show' });
    }
    const booking = await insertBooking({ userId, portId, startOffsetMin: -31 });
    await pool.query("UPDATE ports SET last_seen_at = now() - interval '5 minutes' WHERE id = $1", [portId]);

    expect(await expireHolds()).toEqual({ expired: [], cancelled: [booking.id] });
    expect(await bookingRow(booking.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'Trụ lỗi hoặc mất kết nối khi hết giờ giữ',
    });
    // Đã có 2 lượt no_show: nếu lượt này bị tính thì lần giữ sau bị chặn
    await pool.query('UPDATE ports SET last_seen_at = now() WHERE id = $1', [portId]);
    expect((await hold(driver.accessToken, portId)).status).toBe(201);
  });

  it('expireHolds: cổng đã có người khác giữ lại -> không gửi release, port:hold mang giờ của lượt mới', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(0);
    const other = await driverWith(0, 'b@example.com');
    const old = await insertBooking({ userId: driver.user.id, portId, startOffsetMin: -31 });
    const current = await insertBooking({ userId: other.user.id, portId, startOffsetMin: 0 });

    expect(await expireHolds()).toEqual({ expired: [old.id], cancelled: [] });
    expect(sent('release')).toHaveLength(0);
    expect(holdSpy).toHaveBeenCalledWith({ stationCode: 'ST01', portId, reservedUntil: current.end_time });
    expect((await bookingRow(current.id)).status).toBe('confirmed');
  });

  it('expireHolds: lượt còn giờ thì để nguyên', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(0);
    const booking = await insertBooking({ userId: driver.user.id, portId });

    expect(await expireHolds()).toEqual({ expired: [], cancelled: [] });
    expect((await bookingRow(booking.id)).status).toBe('confirmed');
    expect(publishSpy).not.toHaveBeenCalled();
    expect(holdSpy).not.toHaveBeenCalled();
  });
});

describe('resendReserves', () => {
  it('lượt còn giờ -> gửi lại đúng lệnh reserve cũ, không tạo lệnh mới', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    expect((await hold(driver.accessToken, portId)).status).toBe(201);
    const [first] = sent('reserve');
    publishSpy.mockClear();

    expect(await resendReserves()).toEqual({ sent: 1 });
    expect(sent('reserve')).toEqual([first]);
    const { rows } = await pool.query("SELECT 1 FROM device_commands WHERE action = 'reserve'");
    expect(rows).toHaveLength(1);
  });

  it('đã hết giờ, đã huỷ hoặc người giữ đang bấm sạc -> không gửi', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(50000);
    const { body } = await hold(driver.accessToken, portId);
    expect(await resendReserves({ now: new Date(Date.now() + 31 * 60000) })).toEqual({ sent: 0 });

    const session = await insertSession({ portId, userId: driver.user.id });
    expect(await resendReserves()).toEqual({ sent: 0 });
    await pool.query("UPDATE charging_sessions SET state = 'cancelled', ended_at = now() WHERE id = $1", [session.id]);
    expect(await resendReserves()).toEqual({ sent: 1 });

    await pool.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [body.data.id]);
    expect(await resendReserves()).toEqual({ sent: 0 });
  });
});
