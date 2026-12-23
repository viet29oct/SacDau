const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const publisher = require('../src/services/mqttPublisher');
const deviceCommands = require('../src/services/deviceCommands');
const engine = require('../src/services/sessionEngine');
const { createHold } = require('../src/services/holdActions');
const { expireHolds } = require('../src/services/bookingJobs');
const { runSessionJobs } = require('../src/services/sessionJobs');
const notify = require('../src/services/notify');
const { applyTransaction } = require('../src/services/wallet');
const { createAdmin, createStationWithPort, insertBooking, registerUser, resetDb, useFlatPrices } = require('./helpers');

let publishSpy;
let holdSpy;
beforeEach(async () => {
  await resetDb();
  await useFlatPrices();
  // Lệnh xuống mạch không gửi thật, chỉ ghi nhận lời gọi
  publishSpy = jest.spyOn(publisher, 'publish').mockReturnValue(true);
  holdSpy = jest.spyOn(notify, 'portHoldChanged');
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await resetDb();
  await pool.end();
});

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const driverWith = async (balance, email = 'a@example.com') => {
  const driver = await registerUser({ email });
  if (balance) {
    await withTransaction((client) =>
      applyTransaction(client, { userId: driver.user.id, type: 'adjustment', amount: balance }),
    );
  }
  return driver;
};
const start = (driver, portCode = 'ST01-1') =>
  request(app).post('/sessions').set(auth(driver.accessToken)).send({ portCode });
const setService = (user, portId, serviceStatus) =>
  request(app).patch(`/ports/${portId}/service`).set(auth(user.accessToken)).send({ serviceStatus });
const readHold = async (id) => (await pool.query('SELECT * FROM bookings WHERE id = $1', [id])).rows[0];
const readSessions = async () => (await pool.query('SELECT * FROM charging_sessions ORDER BY id')).rows;
const report = (sessionId, fields, now = new Date()) =>
  engine.handleMessage(
    'stations/ST01/status',
    { stationId: 'ST01', portId: 1, sessionId, stopReason: null, powerKw: 0, energyKwh: 0, temperature: 30, timestamp: null, ...fields },
    { now },
  );
const sentActions = () => publishSpy.mock.calls.map(([, payload]) => payload.action);

describe('Bắt đầu sạc khi cổng có lượt giữ', () => {
  it('người khác giữ -> 409 PORT_RESERVED kèm reservedUntil, không tạo phiên', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    const other = await driverWith(50000, 'b@example.com');
    const hold = await insertBooking({ userId: holder.user.id, portId });

    const res = await start(other);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PORT_RESERVED');
    expect(res.body.error.details).toEqual({ reservedUntil: hold.end_time.toISOString() });
    expect(await readSessions()).toHaveLength(0);
    expect((await readHold(hold.id)).status).toBe('confirmed');
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('thứ tự lỗi: cổng bảo trì có người giữ -> PORT_UNAVAILABLE; ví thiếu tiền ở cổng người khác giữ -> PORT_RESERVED', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    const poor = await driverWith(5000, 'b@example.com');
    await insertBooking({ userId: holder.user.id, portId });

    const reserved = await start(poor);
    expect(reserved.status).toBe(409);
    expect(reserved.body.error.code).toBe('PORT_RESERVED');

    // Đặt thẳng DB để lượt giữ còn nguyên (route bảo trì sẽ huỷ lượt)
    await pool.query("UPDATE ports SET service_status = 'maintenance' WHERE id = $1", [portId]);
    const unavailable = await start(poor);
    expect(unavailable.status).toBe(409);
    expect(unavailable.body.error.code).toBe('PORT_UNAVAILABLE');
  });

  it('người giữ bấm sạc -> lượt giữ còn nguyên; có điện vào xe mới completed', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    const hold = await insertBooking({ userId: holder.user.id, portId });

    const res = await start(holder);
    expect(res.status).toBe(201);
    expect((await readHold(hold.id)).status).toBe('confirmed');
    await report(res.body.data.id, { status: 'plugged' });
    expect((await readHold(hold.id)).status).toBe('confirmed');
    expect(holdSpy).not.toHaveBeenCalled();

    await report(res.body.data.id, { status: 'charging', powerKw: 7 });
    expect(await readHold(hold.id)).toMatchObject({ status: 'completed', cancel_reason: null, cancelled_at: null });
    expect(sentActions()).toEqual(['start']);
    expect(holdSpy).toHaveBeenCalledTimes(1);
    expect(holdSpy).toHaveBeenCalledWith({ stationCode: 'ST01', portId, reservedUntil: null });
  });

  it('người giữ thiếu tiền -> INSUFFICIENT_BALANCE, lượt giữ còn nguyên', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(5000);
    const hold = await insertBooking({ userId: holder.user.id, portId });

    const res = await start(holder);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect((await readHold(hold.id)).status).toBe('confirmed');
    expect(holdSpy).not.toHaveBeenCalled();
  });

  it('lượt giữ đã quá giờ không chặn người khác', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    const other = await driverWith(50000, 'b@example.com');
    await insertBooking({ userId: holder.user.id, portId, startOffsetMin: -31 });

    expect((await start(other)).status).toBe(201);
  });

  it('sạc ở cổng khác: có điện thì lượt giữ cũ tự huỷ, gửi release, không tính là tự huỷ', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    const hold = await insertBooking({ userId: driver.user.id, portId: portIds[0] });

    const res = await start(driver, 'ST01-2');
    expect(res.status).toBe(201);
    expect((await readHold(hold.id)).status).toBe('confirmed');
    await report(res.body.data.id, { portId: 2, status: 'charging', powerKw: 7 });
    expect(await readHold(hold.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'Đã sạc ở cổng khác',
      cancelled_by: null,
    });
    expect(sentActions()).toEqual(['start', 'release']);
    expect(publishSpy).toHaveBeenCalledWith(
      'stations/ST01/cmd',
      expect.objectContaining({ action: 'release', portId: 1 }),
    );
    expect(holdSpy).toHaveBeenCalledWith({ stationCode: 'ST01', portId: portIds[0], reservedUntil: null });
  });

  it('huỷ lượt ở cổng khác bị lỗi -> phiên vẫn chạy', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    await insertBooking({ userId: driver.user.id, portId: portIds[0] });
    const { id } = (await start(driver, 'ST01-2')).body.data;
    jest
      .spyOn(deviceCommands, 'dispatch')
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('mất kết nối broker');
      });

    await expect(report(id, { portId: 2, status: 'charging', powerKw: 7 })).resolves.toMatchObject({ sessionIds: [id] });
    expect((await readSessions())[0].state).toBe('charging');
  });

  it('2 người bấm sạc cùng cổng lúc một người đang giữ -> người giữ được, người kia PORT_RESERVED hoặc PORT_UNAVAILABLE', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    const other = await driverWith(50000, 'b@example.com');
    await insertBooking({ userId: holder.user.id, portId });

    const [otherRes, holderRes] = await Promise.all([start(other), start(holder)]);
    expect(holderRes.status).toBe(201);
    expect(otherRes.status).toBe(409);
    expect(['PORT_RESERVED', 'PORT_UNAVAILABLE']).toContain(otherRes.body.error.code);
    expect((await readSessions()).map((s) => s.user_id)).toEqual([holder.user.id]);
  });
});

describe('Phiên bị huỷ trước khi có điện: lượt giữ còn nguyên', () => {
  const setup = async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    const hold = await insertBooking({ userId: holder.user.id, portId });
    const { id } = (await start(holder)).body.data;
    const [, { commandId }] = publishSpy.mock.calls[0];
    return { portId, holder, hold, sessionId: id, commandId };
  };
  const expectHoldKept = async (hold, endReason) => {
    expect((await readSessions())[0]).toMatchObject({ state: 'cancelled', end_reason: endReason });
    expect(await readHold(hold.id)).toMatchObject({ status: 'confirmed', end_time: hold.end_time });
    expect(sentActions().at(-1)).toBe('reserve');
    expect(publishSpy.mock.calls.at(-1)[0]).toBe('stations/ST01/cmd');
  };

  it('trụ im', async () => {
    const { hold } = await setup();
    await deviceCommands.expireCommands({ now: new Date(Date.now() + 11000) });
    await expectHoldKept(hold, 'no_response');
  });

  it('trụ từ chối', async () => {
    const { hold, commandId } = await setup();
    await deviceCommands.handleAck('stations/ST01/ack', { commandId, portId: 1, result: 'rejected', reason: 'over_temp' });
    await expectHoldKept(hold, 'start_rejected');
  });

  it('không cắm súng', async () => {
    const { hold, sessionId } = await setup();
    await report(sessionId, { status: 'idle', stopReason: 'plug_timeout' });
    await expectHoldKept(hold, 'plug_timeout');
  });

  it('phiên starting kẹt, job huỷ', async () => {
    const { hold, sessionId } = await setup();
    await pool.query("UPDATE device_commands SET status = 'accepted' WHERE session_id = $1", [sessionId]);
    const now = new Date(Date.now() + 151000);
    await runSessionJobs({ now, startedAt: 0, brokerConnectedSince: 1 });
    await expectHoldKept(hold, 'no_response');
  });

  it('người không có lượt giữ thì không gửi reserve', async () => {
    await createStationWithPort();
    await start(await driverWith(50000));
    await deviceCommands.expireCommands({ now: new Date(Date.now() + 11000) });
    expect(sentActions()).toEqual(['start']);
  });

  it('hết giờ giữ lúc đang chờ có điện -> chờ; có điện thì completed, bị huỷ thì no_show', async () => {
    const { hold, sessionId } = await setup();
    const late = new Date(hold.end_time.getTime() + 1000);
    expect(await expireHolds({ now: late })).toEqual({ expired: [], cancelled: [] });
    await report(sessionId, { status: 'charging', powerKw: 7 }, late);
    expect((await readHold(hold.id)).status).toBe('completed');

    await pool.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [hold.id]);
    await pool.query("UPDATE charging_sessions SET state = 'cancelled', ended_at = now()");
    expect(await expireHolds({ now: late })).toEqual({ expired: [hold.id], cancelled: [] });
  });
});

describe('Lượt giữ hết giờ lúc đang bấm sạc ở cổng khác', () => {
  it('không thành no_show, có điện thì huỷ và không tính phút giữ', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    const hold = await insertBooking({ userId: driver.user.id, portId: portIds[0] });
    const { id } = (await start(driver, 'ST01-2')).body.data;
    const late = new Date(hold.end_time.getTime() + 1000);

    expect(await expireHolds({ now: late })).toEqual({ expired: [], cancelled: [] });
    await report(id, { portId: 2, status: 'charging', powerKw: 7 }, late);
    expect(await readHold(hold.id)).toMatchObject({ status: 'cancelled', cancelled_by: null });
  });
});

describe('Đối tác và % chia chụp vào phiên', () => {
  it('phiên giữ đối tác và % của trạm lúc bắt đầu', async () => {
    const { stationId, owner } = await createStationWithPort();
    await pool.query('UPDATE stations SET partner_share_percent = 12 WHERE id = $1', [stationId]);
    const driver = await driverWith(50000);

    expect((await start(driver)).status).toBe(201);
    await pool.query('UPDATE stations SET partner_share_percent = 5, owner_id = NULL WHERE id = $1', [stationId]);
    expect((await readSessions())[0]).toMatchObject({ partner_share_percent: 12, partner_id: owner.user.id });
  });

  it('trạm chưa có đối tác -> 0%', async () => {
    await createStationWithPort({ ownerId: null });
    const driver = await driverWith(50000);

    expect((await start(driver)).status).toBe(201);
    expect((await readSessions())[0]).toMatchObject({ partner_share_percent: 0, partner_id: null });
  });
});

describe('PATCH /ports/:id/service khi cổng có lượt giữ', () => {
  it('bật bảo trì -> lượt giữ cancelled, gửi release, response chỉ có port', async () => {
    const { portId, owner } = await createStationWithPort();
    const holder = await driverWith(50000);
    const hold = await insertBooking({ userId: holder.user.id, portId });

    const res = await setService(owner, portId, 'maintenance');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data)).toEqual(['port']);
    expect(res.body.data.port).toMatchObject({ serviceStatus: 'maintenance', reservedUntil: null });
    expect(await readHold(hold.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'Cổng chuyển sang bảo trì',
      cancelled_by: owner.user.id,
    });
    expect(sentActions()).toEqual(['release']);
    expect(holdSpy).toHaveBeenCalledWith({ stationCode: 'ST01', portId, reservedUntil: null });
  });

  it('tắt bảo trì, hoặc bật khi không có lượt giữ -> không gửi lệnh', async () => {
    const { portId, owner } = await createStationWithPort();
    expect((await setService(owner, portId, 'maintenance')).status).toBe(200);

    // Tắt bảo trì khi cổng có lượt giữ: lượt đó không bị đụng tới
    const holder = await driverWith(50000);
    const hold = await insertBooking({ userId: holder.user.id, portId });
    const res = await setService(owner, portId, 'in_service');
    expect(res.status).toBe(200);
    expect(res.body.data.port.serviceStatus).toBe('in_service');
    expect((await readHold(hold.id)).status).toBe('confirmed');
    expect(publishSpy).not.toHaveBeenCalled();
    expect(holdSpy).not.toHaveBeenCalled();
  });
});

describe('Admin khoá tài khoản đang giữ trụ', () => {
  const setActive = (admin, userId, isActive) =>
    request(app).patch(`/users/${userId}/status`).set(auth(admin.accessToken)).send({ isActive });

  it('khoá tài khoản -> huỷ lượt giữ, tắt đèn, báo web; người khác giữ được ngay', async () => {
    const { portId } = await createStationWithPort();
    const admin = await createAdmin();
    const holder = await driverWith(50000);
    const other = await driverWith(50000, 'b@example.com');
    const hold = await insertBooking({ userId: holder.user.id, portId });

    expect((await setActive(admin, holder.user.id, false)).status).toBe(200);
    // cancelled_by là admin nên không trừ vào 90 phút của người giữ
    expect(await readHold(hold.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'Tài khoản bị khoá',
      cancelled_by: admin.user.id,
    });
    expect(sentActions()).toEqual(['release']);
    expect(holdSpy).toHaveBeenCalledWith({ stationCode: 'ST01', portId, reservedUntil: null });

    const again = await request(app).post('/bookings').set(auth(other.accessToken)).send({ portId });
    expect(again.status).toBe(201);
  });

  it('mở khoá tài khoản không đụng lượt giữ', async () => {
    const { portId } = await createStationWithPort();
    const admin = await createAdmin();
    const holder = await driverWith(50000);
    const hold = await insertBooking({ userId: holder.user.id, portId });

    expect((await setActive(admin, holder.user.id, true)).status).toBe(200);
    expect((await readHold(hold.id)).status).toBe('confirmed');
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('yêu cầu giữ trụ tới đúng lúc tài khoản vừa bị khoá -> không tạo lượt giữ', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [holder.user.id]);

    await expect(createHold({ id: holder.user.id }, { portId })).rejects.toMatchObject({ status: 401 });
    expect((await pool.query('SELECT 1 FROM bookings')).rows).toHaveLength(0);
  });
});
