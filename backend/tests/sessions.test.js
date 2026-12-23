const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const publisher = require('../src/services/mqttPublisher');
const { applyTransaction } = require('../src/services/wallet');
const { createAdmin, createOwner, createStationWithPort, insertBooking, insertSession, registerUser, resetDb, useFlatPrices } = require('./helpers');

let publishSpy;
beforeEach(async () => {
  await resetDb();
  // Lệnh xuống mạch không gửi thật, chỉ ghi nhận lời gọi
  publishSpy = jest.spyOn(publisher, 'publish').mockReturnValue(true);
});
afterEach(() => jest.restoreAllMocks());
// Bảng giá nằm trong DB: trả lại bảng mặc định cho file test sau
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
const start = (token, body) => request(app).post('/sessions').set(auth(token)).send(body);
const stop = (token, id) => request(app).post(`/sessions/${id}/stop`).set(auth(token));
const stopCommands = async (sessionId) =>
  (
    await pool.query("SELECT * FROM device_commands WHERE session_id = $1 AND action = 'stop' ORDER BY created_at", [
      sessionId,
    ])
  ).rows;

describe('POST /sessions — bắt đầu sạc', () => {
  beforeEach(useFlatPrices);

  it('bắt đầu sạc: tạo phiên starting, gửi lệnh start đúng payload', async () => {
    await createStationWithPort();
    const driver = await driverWith(30000);
    const res = await start(driver.accessToken, { portCode: 'ST01-1' });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ state: 'starting', maxEnergyKwh: 7.142, unitPrice: 4200, portCode: 'ST01-1' });
    expect(publishSpy).toHaveBeenCalledWith(
      'stations/ST01/cmd',
      expect.objectContaining({
        action: 'start',
        sessionId: res.body.data.id,
        maxEnergyKwh: 7.142,
        maxPowerKw: 22,
        portId: 1,
      }),
    );
  });

  it('luật bắt đầu theo thứ tự: trạm ngừng -> cổng bận -> đang có phiên -> thiếu tiền', async () => {
    const st1 = await createStationWithPort({ portsCount: 3 });
    const st2 = await createStationWithPort({ code: 'ST02' });
    await pool.query('UPDATE stations SET is_active = false WHERE id = $1', [st2.stationId]);
    await pool.query("UPDATE ports SET status = 'fault' WHERE id IN ($1, $2)", [st2.portId, st1.portIds[0]]);
    // Tài xế 1: ví 0 và đang có phiên ở cổng 3 -> vi phạm mọi luật sau
    const driver = await driverWith(0);
    const open = await insertSession({ portId: st1.portIds[2], userId: driver.user.id, state: 'charging' });

    const codes = [];
    for (const portCode of ['ST02-1', 'ST01-1', 'ST01-2']) {
      const res = await start(driver.accessToken, { portCode });
      expect(res.status).toBe(409);
      codes.push(res.body.error.code);
      if (res.body.error.code === 'SESSION_ACTION_NOT_ALLOWED') expect(res.body.error.details).toEqual({ sessionId: open.id });
    }
    const poor = await driverWith(5000, 'b@example.com');
    const res = await start(poor.accessToken, { portCode: 'ST01-2' });
    expect(res.status).toBe(409);
    codes.push(res.body.error.code);
    expect(res.body.error.details).toEqual({ balance: 5000, minBalance: 20000, minTopup: 20000 });

    expect(codes).toEqual([
      'STATION_NOT_OPERATIONAL',
      'PORT_UNAVAILABLE',
      'SESSION_ACTION_NOT_ALLOWED',
      'INSUFFICIENT_BALANCE',
    ]);
  });

  it('cổng bảo trì / lỗi / mất kết nối -> PORT_UNAVAILABLE', async () => {
    const { portIds } = await createStationWithPort({ portsCount: 3 });
    await pool.query("UPDATE ports SET service_status = 'maintenance' WHERE id = $1", [portIds[0]]);
    await pool.query("UPDATE ports SET status = 'fault' WHERE id = $1", [portIds[1]]);
    await pool.query('UPDATE ports SET last_seen_at = NULL WHERE id = $1', [portIds[2]]);
    const driver = await driverWith(50000);
    for (const portCode of ['ST01-1', 'ST01-2', 'ST01-3']) {
      const res = await start(driver.accessToken, { portCode });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PORT_UNAVAILABLE');
    }
  });

  it('amountLimit lớn hơn số dư -> lấy theo số dư', async () => {
    await createStationWithPort();
    const driver = await driverWith(30000);
    const res = await start(driver.accessToken, { portCode: 'ST01-1', amountLimit: 200000 });
    expect(res.body.data.amountLimit).toBe(30000);
  });

  it('amountLimit dưới 1.000đ -> 400', async () => {
    await createStationWithPort();
    const driver = await driverWith(30000);
    const res = await start(driver.accessToken, { portCode: 'ST01-1', amountLimit: 999 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('ví 30.000đ không gửi amountLimit -> 7,142 kWh', async () => {
    await createStationWithPort();
    const driver = await driverWith(30000);
    const res = await start(driver.accessToken, { portCode: 'ST01-1' });
    expect(res.body.data).toMatchObject({ amountLimit: 30000, maxEnergyKwh: 7.142 });
  });

  it('giá đúng ở mốc 22/60/120 kW', async () => {
    await createStationWithPort({ powers: [22, 60, 120] });
    const prices = [];
    for (const n of [1, 2, 3]) {
      const driver = await driverWith(80000, `d${n}@example.com`);
      prices.push((await start(driver.accessToken, { portCode: `ST01-${n}` })).body.data.unitPrice);
    }
    expect(prices).toEqual([4200, 4800, 5400]);
  });

  it('đổi giá giữa phiên không ảnh hưởng phiên đang chạy', async () => {
    await createStationWithPort({ portsCount: 2 });
    const admin = await createAdmin();
    const d1 = await driverWith(50000);
    const first = await start(d1.accessToken, { portCode: 'ST01-1' });

    const put = await request(app)
      .put('/price-tiers')
      .set(auth(admin.accessToken))
      .send([
        { minPowerKw: 0, prices: { offPeak: 2900, normal: 3900, peak: 5900 } },
        { minPowerKw: 22, prices: { offPeak: 3000, normal: 5000, peak: 7000 } },
      ]);
    expect(put.status).toBe(200);

    const d2 = await driverWith(50000, 'b@example.com');
    const second = await start(d2.accessToken, { portCode: 'ST01-2' });
    expect(second.body.data.prices).toEqual({ offPeak: 3000, normal: 5000, peak: 7000 });
    expect([3000, 5000, 7000]).toContain(second.body.data.unitPrice);
    const old = await request(app).get(`/sessions/${first.body.data.id}`).set(auth(d1.accessToken));
    expect(old.body.data).toMatchObject({ unitPrice: 4200, prices: { offPeak: 4200, normal: 4200, peak: 4200 } });
  });

  it('2 tài xế bấm cùng cổng cùng lúc -> 1 thành công', async () => {
    await createStationWithPort();
    const d1 = await driverWith(50000);
    const d2 = await driverWith(50000, 'b@example.com');
    const results = await Promise.all([
      start(d1.accessToken, { portCode: 'ST01-1' }),
      start(d2.accessToken, { portCode: 'ST01-1' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409).body.error.code).toBe('PORT_UNAVAILABLE');
  });
});

describe('POST /sessions/:id/stop — dừng sạc', () => {
  it('dừng phiên: chủ phiên 202, bấm lại không thêm lệnh', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(0);
    const session = await insertSession({ portId, userId: driver.user.id, state: 'charging' });

    expect((await stop(driver.accessToken, session.id)).status).toBe(202);
    const again = await stop(driver.accessToken, session.id);
    expect(again.status).toBe(202);
    expect(again.body.data.stopRequestedAt).not.toBeNull();
    const cmds = await stopCommands(session.id);
    expect(cmds.map((c) => c.stop_cause)).toEqual(['user']);
  });

  it('dừng phiên của người khác (IDOR) -> 403; đối tác đúng trạm -> 202 staff', async () => {
    const { portId, owner } = await createStationWithPort();
    const driver = await driverWith(0);
    const other = await driverWith(0, 'b@example.com');
    const otherOwner = await createOwner({ email: 'owner2@example.com' });
    const session = await insertSession({ portId, userId: driver.user.id, state: 'charging' });

    expect((await stop(other.accessToken, session.id)).status).toBe(403);
    expect((await stop(otherOwner.accessToken, session.id)).status).toBe(403);
    expect((await stop(owner.accessToken, session.id)).status).toBe(202);
    expect((await stopCommands(session.id)).map((c) => c.stop_cause)).toEqual(['staff']);
  });

  it('dừng phiên đã finished -> 409', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(0);
    const session = await insertSession({
      portId,
      userId: driver.user.id,
      state: 'finished',
      finishedAt: new Date(),
      endReason: 'user_stop',
    });
    const res = await stop(driver.accessToken, session.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SESSION_ACTION_NOT_ALLOWED');
  });
});

describe('Đọc phiên, cổng, bảng giá', () => {
  it('GET /sessions/me có phiên cancelled, đủ field contract', async () => {
    const { portId } = await createStationWithPort();
    const driver = await driverWith(0);
    const session = await insertSession({ portId, userId: driver.user.id, state: 'cancelled' });
    await pool.query("UPDATE charging_sessions SET ended_at = now(), end_reason = 'no_response' WHERE id = $1", [
      session.id,
    ]);

    const res = await request(app).get('/sessions/me').set(auth(driver.accessToken));
    expect(res.status).toBe(200);
    const [item] = res.body.data;
    expect(Object.keys(item)).toEqual([
      'id', 'userId', 'portId', 'stationId', 'stationName', 'portCode', 'state', 'startedAt', 'finishedAt',
      'endedAt', 'stopRequestedAt', 'unitPrice', 'prices', 'amountLimit', 'maxEnergyKwh', 'energyKwh', 'energyCost',
      'energyBands', 'idleMinutes', 'idleFee', 'cost', 'needsReview', 'endReason',
    ]);
    expect(item).toMatchObject({
      id: session.id,
      state: 'cancelled',
      stationName: 'Trạm test',
      portCode: 'ST01-1',
      endReason: 'no_response',
    });
  });

  it('trạm đổi đối tác: người mới không thấy phiên cũ, người cũ vẫn xem được', async () => {
    const { stationId, portId, owner: before } = await createStationWithPort();
    const after = await createOwner({ email: 'owner2@example.com' });
    const admin = await createAdmin();
    const driver = await driverWith(0);
    const session = await insertSession({ portId, userId: driver.user.id, state: 'charging' });
    await pool.query('UPDATE stations SET owner_id = $2 WHERE id = $1', [stationId, after.user.id]);
    const get = (token, url) => request(app).get(url).set(auth(token));

    const list = await get(after.accessToken, `/stations/${stationId}/sessions`);
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([]);
    expect((await get(after.accessToken, `/sessions/${session.id}`)).status).toBe(403);

    const old = await get(before.accessToken, `/sessions/${session.id}`);
    expect(old.status).toBe(200);
    expect(old.body.data).not.toHaveProperty('partnerId');
    expect((await get(admin.accessToken, `/stations/${stationId}/sessions`)).body.data).toHaveLength(1);
  });

  it('id lớn hơn integer của Postgres -> 404', async () => {
    const admin = await createAdmin();
    for (const url of ['/sessions/99999999999', '/stations/99999999999/sessions']) {
      expect((await request(app).get(url).set(auth(admin.accessToken))).status).toBe(404);
    }
  });

  it('GET /ports/by-code trả cổng kèm giá; mã sai -> 404', async () => {
    await createStationWithPort();
    const res = await request(app).get('/ports/by-code/ST01-1');
    expect(res.status).toBe(200);
    const { port } = res.body.data;
    expect(port).toMatchObject({ code: 'ST01-1', maxPowerKw: 22, prices: { offPeak: 3200, normal: 4200, peak: 6200 } });
    expect(Object.values(port.prices)).toContain(port.pricePerKwh);
    expect(port.nextPrice.pricePerKwh).not.toBe(port.pricePerKwh);
    expect(new Date(port.nextPrice.from).getTime()).toBeGreaterThan(Date.now() - 1000);
    expect(res.body.data.station).toMatchObject({ name: 'Trạm test', location: { lat: 21.0368, lng: 105.7829 } });

    expect((await request(app).get('/ports/by-code/ST01-9')).status).toBe(404);
    expect((await request(app).get('/ports/by-code/st01-1')).status).toBe(404);
  });

  it('PATCH /ports/:id: admin đổi công suất, có phiên mở -> 409, owner -> 403', async () => {
    const { portId, owner } = await createStationWithPort();
    const admin = await createAdmin();
    const patch = (token, body) => request(app).patch(`/ports/${portId}`).set(auth(token)).send(body);

    const res = await patch(admin.accessToken, { maxPowerKw: 60 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ maxPowerKw: 60, prices: { normal: 4800 }, code: 'ST01-1' });
    expect((await patch(owner.accessToken, { maxPowerKw: 22 })).status).toBe(403);

    const driver = await driverWith(0);
    await insertSession({ portId, userId: driver.user.id, state: 'charging' });
    const busy = await patch(admin.accessToken, { maxPowerKw: 22 });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('PORT_UNAVAILABLE');
  });

  it('PATCH /ports/:id: đang có người giữ -> 409; lượt đã quá giờ -> đổi được', async () => {
    const { portId } = await createStationWithPort();
    const admin = await createAdmin();
    const driver = await driverWith(0);
    const patch = () => request(app).patch(`/ports/${portId}`).set(auth(admin.accessToken)).send({ maxPowerKw: 60 });

    const hold = await insertBooking({ userId: driver.user.id, portId });
    const held = await patch();
    expect(held.status).toBe(409);
    expect(held.body.error).toMatchObject({
      code: 'PORT_UNAVAILABLE',
      message: 'Cổng đang có người giữ, chưa đổi được công suất',
    });

    await pool.query(
      "UPDATE bookings SET start_time = now() - interval '31 minutes', end_time = now() - interval '1 minute' WHERE id = $1",
      [hold.id],
    );
    const after = await patch();
    expect(after.status).toBe(200);
    expect(after.body.data.maxPowerKw).toBe(60);
  });

  it('PUT /price-tiers: admin thay bảng, có audit; thiếu bậc 0 -> 400; driver -> 403', async () => {
    const admin = await createAdmin();
    const driver = await driverWith(0);
    const put = (token, body) => request(app).put('/price-tiers').set(auth(token)).send(body);

    const res = await put(admin.accessToken, [
      { minPowerKw: 50, prices: { offPeak: 3000, normal: 5000, peak: 7000 } },
      { minPowerKw: 0, prices: { offPeak: 2000, normal: 3500, peak: 5000 } },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { minPowerKw: 0, prices: { offPeak: 2000, normal: 3500, peak: 5000 } },
      { minPowerKw: 50, prices: { offPeak: 3000, normal: 5000, peak: 7000 } },
    ]);
    expect((await request(app).get('/price-tiers')).body.data).toEqual(res.body.data);
    const { rows } = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'price_tiers.replace'");
    expect(rows).toHaveLength(1);

    const bad = await put(admin.accessToken, [{ minPowerKw: 22, prices: { offPeak: 3200, normal: 4200, peak: 6200 } }]);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    expect((await put(driver.accessToken, [{ minPowerKw: 0, prices: { offPeak: 1, normal: 1, peak: 1 } }])).status).toBe(403);
  });

  it('POST /stations với ports có công suất từng cổng', async () => {
    const admin = await createAdmin();
    const res = await request(app)
      .post('/stations')
      .set(auth(admin.accessToken))
      .send({ name: 'Trạm Cầu Giấy', code: 'ST01', lat: 21.0368, lng: 105.7829, ports: [{ maxPowerKw: 22 }, { maxPowerKw: 60 }] });
    expect(res.status).toBe(201);
    expect(res.body.data.ports).toHaveLength(2);
    expect(res.body.data.ports[1]).toMatchObject({ maxPowerKw: 60, code: 'ST01-2', prices: { normal: 4800 } });
  });
});
