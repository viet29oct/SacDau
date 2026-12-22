const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const publisher = require('../src/services/mqttPublisher');
const deviceCommands = require('../src/services/deviceCommands');
const notify = require('../src/services/notify');
const { applyTransaction } = require('../src/services/wallet');
const { createStationWithPort, insertBooking, registerUser, resetDb } = require('./helpers');

let publishSpy;
let holdSpy;
beforeEach(async () => {
  await resetDb();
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

  it('người giữ bắt đầu sạc -> 201, lượt giữ completed, chỉ gửi lệnh start', async () => {
    const { portId } = await createStationWithPort();
    const holder = await driverWith(50000);
    const hold = await insertBooking({ userId: holder.user.id, portId });

    const res = await start(holder);
    expect(res.status).toBe(201);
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

  it('bắt đầu ở cổng khác -> lượt giữ cũ bị huỷ và gửi release cho cổng cũ', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    const hold = await insertBooking({ userId: driver.user.id, portId: portIds[0] });

    const res = await start(driver, 'ST01-2');
    expect(res.status).toBe(201);
    expect(await readHold(hold.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'Đã bắt đầu sạc ở cổng khác',
      cancelled_by: driver.user.id,
    });
    expect(sentActions()).toEqual(['start', 'release']);
    expect(publishSpy).toHaveBeenCalledWith(
      'stations/ST01/cmd',
      expect.objectContaining({ action: 'release', portId: 1 }),
    );
    expect(holdSpy).toHaveBeenCalledWith({ stationCode: 'ST01', portId: portIds[0], reservedUntil: null });
  });

  it('huỷ lượt ở cổng khác bị lỗi -> phiên vẫn 201', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 2 });
    const driver = await driverWith(50000);
    await insertBooking({ userId: driver.user.id, portId: portIds[0] });
    const dispatchSpy = jest
      .spyOn(deviceCommands, 'dispatch')
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('mất kết nối broker');
      });

    const res = await start(driver, 'ST01-2');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ state: 'starting', portCode: 'ST01-2' });
    expect(dispatchSpy).toHaveBeenCalledTimes(2);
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

describe('Mức chia cho đối tác chụp vào phiên', () => {
  it('phiên chụp mức chia của trạm có đối tác', async () => {
    const { stationId } = await createStationWithPort();
    const setShare = (share) =>
      pool.query('UPDATE stations SET partner_share_per_kwh = $1 WHERE id = $2', [share, stationId]);
    await setShare(900);
    const driver = await driverWith(50000);

    expect((await start(driver)).status).toBe(201);
    expect((await readSessions())[0].partner_share_per_kwh).toBe(900);
    await setShare(100);
    expect((await readSessions())[0].partner_share_per_kwh).toBe(900);
  });

  it('trạm chưa có đối tác -> mức chia của phiên là 0', async () => {
    const { stationId } = await createStationWithPort();
    await pool.query('UPDATE stations SET owner_id = NULL WHERE id = $1', [stationId]);
    const driver = await driverWith(50000);

    expect((await start(driver)).status).toBe(201);
    expect((await readSessions())[0].partner_share_per_kwh).toBe(0);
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
