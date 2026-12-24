const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const engine = require('../src/services/sessionEngine');
const deviceCommands = require('../src/services/deviceCommands');
const publisher = require('../src/services/mqttPublisher');
const { applyTransaction } = require('../src/services/wallet');
const { runWatchdog } = require('../src/services/watchdog');
const { runSessionJobs } = require('../src/services/sessionJobs');
const { toChargingSession } = require('../src/services/chargingSessions');
const notify = require('../src/services/notify');
const {
  createAdmin,
  createStationWithPort,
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
afterAll(() => pool.end());

const MIN = 60 * 1000;
const T0 = new Date(Date.now() - 10 * MIN);
const at = (minutes) => new Date(T0.getTime() + minutes * MIN);

const send = (overrides = {}, minutes = 0, topic) => {
  const payload = {
    stationId: 'ST01',
    portId: 1,
    status: 'charging',
    sessionId: null,
    stopReason: null,
    powerKw: 7.4,
    energyKwh: 0,
    temperature: 30,
    timestamp: at(minutes).toISOString(),
    ...overrides,
  };
  return engine.handleMessage(topic ?? `stations/${payload.stationId}/status`, payload, { now: at(minutes) });
};

const sessionsOf = async (portId) =>
  (await pool.query('SELECT * FROM charging_sessions WHERE port_id = $1 ORDER BY id', [portId])).rows;

const sessionById = async (id) => (await pool.query('SELECT * FROM charging_sessions WHERE id = $1', [id])).rows[0];
const balanceOf = async (userId) =>
  (await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [userId])).rows[0].wallet_balance;
const walletRows = async (userId) =>
  (await pool.query('SELECT * FROM wallet_transactions WHERE user_id = $1 ORDER BY id', [userId])).rows;
const commandsOf = async (portId) =>
  (await pool.query('SELECT * FROM device_commands WHERE port_id = $1 ORDER BY created_at, id', [portId])).rows;
const portRow = async (portId) =>
  (
    await pool.query(
      'SELECT p.id, p.port_number, s.code AS station_code FROM ports p JOIN stations s ON s.id = p.station_id WHERE p.id = $1',
      [portId],
    )
  ).rows[0];

const setBalance = (userId, amount) =>
  withTransaction((client) => applyTransaction(client, { userId, type: 'adjustment', amount }));

const createCmd = async (portId, sessionId, action, { stopCause = null, now = at(0) } = {}) =>
  withTransaction(async (client) =>
    deviceCommands.createCommand(client, { port: await portRow(portId), sessionId, action, stopCause }, now),
  );

// Trạm ST01 chưa có bản tin nào (5.3 tính thời gian từ started_at) + tài xế + phiên bắt đầu lúc T0
const setupSession = async ({ powers, portsCount = 1, balance = 0, email, ...sessionFields } = {}) => {
  const station = await createStationWithPort({ online: false, portsCount, ...(powers ? { powers } : {}) });
  const driver = await registerUser(email ? { email } : {});
  if (balance) await setBalance(driver.user.id, balance);
  const session = await insertSession({
    portId: station.portId,
    userId: driver.user.id,
    state: 'charging',
    startedAt: at(0),
    ...sessionFields,
  });
  return { ...station, driver, session };
};

const afterSeconds = (date, seconds) => new Date(date.getTime() + seconds * 1000);

describe('Bản tin xấu / thiết bị trục trặc', () => {
  it('topic khác stationId, payload sai, cổng lạ -> bỏ qua, không ghi gì', async () => {
    const { portId } = await createStationWithPort();
    expect(await send({}, 1, 'stations/ST99/status')).toEqual({ ignored: 'topic_mismatch' });
    expect(await send({ status: 'exploded' }, 1)).toEqual({ ignored: 'invalid_payload' });
    expect(await send({ powerKw: 500 }, 1)).toEqual({ ignored: 'invalid_payload' });
    expect(await send({ portId: 9 }, 1)).toEqual({ ignored: 'unknown_port' });
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM telemetry WHERE port_id = $1', [portId]);
    expect(rows[0].n).toBe(0);
  });

  it('đồng hồ thiết bị sai (1970) -> recorded_at dùng giờ server', async () => {
    const { portId } = await createStationWithPort();
    await send({ timestamp: '1970-01-01T00:00:00Z' }, 1);
    const { rows } = await pool.query('SELECT recorded_at FROM telemetry WHERE port_id = $1', [portId]);
    expect(new Date(rows[0].recorded_at).getTime()).toBe(at(1).getTime());
  });
});

describe('Sự cố theo điều kiện vận hành (nhiệt độ, độ ẩm, công suất)', () => {
  const incidentsOf = async (portId, type) =>
    (await pool.query('SELECT * FROM incidents WHERE port_id = $1 AND type = $2', [portId, type])).rows;

  afterEach(() => jest.restoreAllMocks());

  it('nhiệt độ >= 60°C -> mở overheat kèm giá trị, báo 1 lần; hạ dưới 55°C -> phục hồi; nóng lại -> báo lại', async () => {
    const { portId } = await createStationWithPort();
    const alertSpy = jest.spyOn(notify, 'alert');
    await send({ status: 'idle', powerKw: 0, temperature: 62 }, 0);
    await send({ status: 'idle', powerKw: 0, temperature: 65 }, 0.1);
    let [incident] = await incidentsOf(portId, 'overheat');
    expect(incident.detail).toContain('65');
    expect(alertSpy.mock.calls.filter(([a]) => a.type === 'port_overheat')).toHaveLength(1);

    await send({ status: 'idle', powerKw: 0, temperature: 57 }, 0.2); // trong vùng trễ -> chưa phục hồi
    expect((await incidentsOf(portId, 'overheat'))[0].recovered_at).toBeNull();
    await send({ status: 'idle', powerKw: 0, temperature: 40 }, 0.3);
    expect((await incidentsOf(portId, 'overheat'))[0].recovered_at).not.toBeNull();

    await send({ status: 'idle', powerKw: 0, temperature: 70 }, 0.4);
    [incident] = await incidentsOf(portId, 'overheat');
    expect(incident.recovered_at).toBeNull();
    expect(alertSpy.mock.calls.filter(([a]) => a.type === 'port_overheat')).toHaveLength(2);
  });

  it('độ ẩm >= 85% -> mở high_humidity; lưu độ ẩm vào telemetry; không gửi humidity -> không đụng sự cố', async () => {
    const { portId } = await createStationWithPort();
    await send({ status: 'idle', powerKw: 0, humidity: 90 }, 0);
    await send({ status: 'idle', powerKw: 0 }, 0.1);
    const rows = await incidentsOf(portId, 'high_humidity');
    expect(rows).toHaveLength(1);
    expect(rows[0].recovered_at).toBeNull();
    const { rows: tel } = await pool.query('SELECT humidity FROM telemetry WHERE port_id = $1 ORDER BY id', [portId]);
    expect(tel.map((t) => (t.humidity === null ? null : Number(t.humidity)))).toEqual([90, null]);
  });

  it('công suất nhảy >= 3 lần (lệch >= 3 kW) trong 60 giây khi đang sạc -> power_unstable; ổn định lại -> phục hồi', async () => {
    const { portId } = await createStationWithPort();
    await send({ powerKw: 7 }, 0);
    await send({ powerKw: 7.5 }, 0.1); // lệch nhỏ, không tính
    await send({ powerKw: 15 }, 0.2);
    await send({ powerKw: 4 }, 0.3);
    expect(await incidentsOf(portId, 'power_unstable')).toHaveLength(0); // mới 2 lần
    await send({ powerKw: 18 }, 0.4);
    const [incident] = await incidentsOf(portId, 'power_unstable');
    expect(incident.detail).toContain('3 lần');

    // Cửa sổ 60 giây sau không còn lần nhảy nào -> phục hồi
    await send({ powerKw: 18 }, 1.5);
    await send({ powerKw: 18 }, 1.6);
    expect((await incidentsOf(portId, 'power_unstable'))[0].recovered_at).not.toBeNull();
  });

  it('cắm súng rồi vặn tăng dần 0 -> 21 kW là 1 lần nhảy, không mở power_unstable', async () => {
    const { portId } = await createStationWithPort();
    await send({ status: 'idle', powerKw: 0 }, 0);
    await send({ powerKw: 7 }, 0.02);
    await send({ powerKw: 14 }, 0.04);
    await send({ powerKw: 21 }, 0.06);
    await send({ powerKw: 22 }, 0.08);
    expect(await incidentsOf(portId, 'power_unstable')).toHaveLength(0);
  });

  it('đồng hồ thiết bị chậm 2 phút (vẫn trong mức lệch cho phép) vẫn phát hiện power_unstable', async () => {
    const { portId } = await createStationWithPort();
    const late = (minutes) => ({ timestamp: at(minutes - 2).toISOString() });
    await send({ powerKw: 4, ...late(0) }, 0);
    await send({ powerKw: 18, ...late(0.1) }, 0.1);
    await send({ powerKw: 4, ...late(0.2) }, 0.2);
    await send({ powerKw: 18, ...late(0.3) }, 0.3);
    expect(await incidentsOf(portId, 'power_unstable')).toHaveLength(1);
  });

  it('GET /incidents trả thêm detail, tên trạm, số cổng', async () => {
    const { owner } = await createStationWithPort();
    await send({ status: 'idle', powerKw: 0, temperature: 75 }, 0);
    const res = await request(app).get('/incidents').set('Authorization', `Bearer ${owner.accessToken}`);
    expect(res.body.data[0]).toMatchObject({ type: 'overheat', stationName: 'Trạm test', portNumber: 1 });
    expect(res.body.data[0].detail).toContain('75');
  });
});

describe('Bắt đầu phiên theo lệnh start', () => {
  it('phiên starting nhận charging kèm sessionId -> charging, lệnh start accepted', async () => {
    const { portId, session } = await setupSession({ state: 'starting' });
    const cmd = await createCmd(portId, session.id, 'start');
    await send({ sessionId: session.id, energyKwh: 0 }, 0.1);
    expect((await sessionById(session.id)).state).toBe('charging');
    const [row] = await commandsOf(portId);
    expect(row).toMatchObject({ id: cmd.id, status: 'accepted' });
  });

  it('phiên starting nhận idle/plugged -> bỏ qua nhưng ghi bằng chứng', async () => {
    const { portId, session } = await setupSession({ state: 'starting' });
    await createCmd(portId, session.id, 'start');
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 0.1);
    expect((await sessionById(session.id)).state).toBe('starting');
    expect((await commandsOf(portId))[0].status).toBe('accepted');
  });

  it('plug_timeout -> huỷ, không trừ tiền', async () => {
    const { session, driver } = await setupSession({ state: 'starting' });
    await send({ status: 'idle', sessionId: session.id, stopReason: 'plug_timeout', powerKw: 0 }, 2);
    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'cancelled', end_reason: 'plug_timeout' });
    expect(Number(row.cost)).toBe(0);
    expect(await walletRows(driver.user.id)).toHaveLength(0);
  });

  it('bấm Dừng trước khi cắm súng -> huỷ user_stop, không trừ tiền', async () => {
    const { session, driver, portId } = await setupSession({ state: 'starting', balance: 30000 });
    await createCmd(portId, session.id, 'stop', { stopCause: 'user' });
    await send({ status: 'idle', sessionId: session.id, stopReason: 'remote_stop', powerKw: 0, energyKwh: 0 }, 0.5);
    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'cancelled', end_reason: 'user_stop' });
    expect(Number(row.cost)).toBe(0);
    expect(await walletRows(driver.user.id)).toHaveLength(1); // chỉ dòng nạp ban đầu
  });

  it('charging thiếu sessionId không mở phiên', async () => {
    const { portId } = await createStationWithPort({ online: false });
    const result = await send({ status: 'charging' }, 0);
    expect(result.sessionIds).toEqual([]);
    expect(await sessionsOf(portId)).toHaveLength(0);
  });
});

describe('Điện năng và chốt tiền vào ví', () => {
  it('điện năng tăng vượt công suất cổng x thời gian -> không nhận, needsReview', async () => {
    const { session } = await setupSession();
    await send({ sessionId: session.id, energyKwh: 5 }, 1);
    const row = await sessionById(session.id);
    expect(Number(row.energy_kwh)).toBe(0);
    expect(row.needs_review).toBe(true);
  });

  it('cổng 60 kW nhận được mức tăng mà cổng 22 kW không nhận', async () => {
    const { session } = await setupSession({ powers: [60] });
    await send({ sessionId: session.id, energyKwh: 0.9 }, 1);
    expect(Number((await sessionById(session.id)).energy_kwh)).toBe(0.9);
  });

  it('mạch khởi động lại (bản tin không sessionId) -> device_restart, trừ phần đã ghi nhận', async () => {
    const { session, driver } = await setupSession({ energyKwh: 2, balance: 50000 });
    await send({ status: 'plugged', sessionId: null, powerKw: 0, energyKwh: 0 }, 30);
    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'finished', end_reason: 'device_restart' });
    expect(Number(row.energy_cost)).toBe(8400);
    expect(await balanceOf(driver.user.id)).toBe(41600);
  });

  it('finished/energy_limit -> trừ tiền điện vào ví, phiên finished', async () => {
    const { session, driver } = await setupSession({ balance: 30000, maxEnergyKwh: 7.142 });
    await send({ sessionId: session.id, energyKwh: 0 }, 0);
    await send({ sessionId: session.id, energyKwh: 3.5 }, 15);
    await send({ sessionId: session.id, energyKwh: 7 }, 30);
    await send({ status: 'finished', sessionId: session.id, stopReason: 'energy_limit', powerKw: 0, energyKwh: 7.142 }, 31);

    const row = await sessionById(session.id);
    expect(row.state).toBe('finished');
    expect(Number(row.energy_cost)).toBe(29996);
    expect(await balanceOf(driver.user.id)).toBe(4);
    const charges = (await walletRows(driver.user.id)).filter((t) => t.type === 'charge');
    expect(charges.map((t) => t.amount)).toEqual([-29996]);
  });

  it('fault/over_temp giữa phiên -> closed over_temp ngay, không tính phí; rút súng sau đó không đổi gì', async () => {
    const { session } = await setupSession();
    await send({ sessionId: session.id, energyKwh: 1 }, 5);
    await send({ status: 'fault', sessionId: session.id, stopReason: 'over_temp', powerKw: 0, energyKwh: 1 }, 10);
    let row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'closed', end_reason: 'over_temp' });
    expect(new Date(row.ended_at).getTime()).toBe(at(10).getTime());

    await send({ status: 'idle', sessionId: session.id, powerKw: 0, energyKwh: 1 }, 40);
    row = await sessionById(session.id);
    expect(row.state).toBe('closed');
    expect(Number(row.idle_fee)).toBe(0);
  });

  it('mỗi stopReason ra đúng endReason', async () => {
    // Mỗi cổng chỉ có 1 phiên mở -> mỗi ca dùng 1 cổng riêng
    const { portIds } = await createStationWithPort({ online: false, portsCount: 12 });
    let next = 0;
    const newSession = () => insertSession({ portId: portIds[next++], userId: null, state: 'charging', startedAt: at(0) });
    const cases = [
      ['energy_limit', 'finished', 'energy_limit', false],
      ['offline_timeout', 'finished', 'offline_timeout', false],
      ['unplugged', 'idle', 'unplugged', false],
      ['over_temp', 'fault', 'over_temp', false],
      ['fault', 'fault', 'device_fault', false],
      [null, 'fault', 'device_fault', false],
      [null, 'finished', 'device_fault', true],
    ];
    for (const [stopReason, status, endReason, needsReview] of cases) {
      expect(await engine.mapStopReason(pool, await newSession(), stopReason, status)).toEqual({ endReason, needsReview });
    }

    const remote = [
      ['user', 'user_stop'],
      ['staff', 'staff_stop'],
      ['vehicle_full', 'vehicle_full'],
      ['energy_limit', 'energy_limit'],
    ];
    for (const [stopCause, endReason] of remote) {
      const session = await newSession();
      await createCmd(session.port_id, session.id, 'stop', { stopCause: 'reconcile', now: at(2) }); // reconcile không tính
      await createCmd(session.port_id, session.id, 'stop', { stopCause, now: at(1) });
      expect(await engine.mapStopReason(pool, session, 'remote_stop', 'finished')).toEqual({ endReason, needsReview: false });
    }
    expect(await engine.mapStopReason(pool, await newSession(), 'remote_stop', 'finished')).toEqual({
      endReason: 'staff_stop',
      needsReview: true,
    });
  });

  it('rút súng khi đang sạc -> closed unplugged, không phí chiếm chỗ', async () => {
    const { session } = await setupSession();
    await send({ sessionId: session.id, energyKwh: 1 }, 5);
    await send({ status: 'idle', sessionId: session.id, stopReason: 'unplugged', powerKw: 0, energyKwh: 1 }, 10);
    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'closed', end_reason: 'unplugged' });
    expect(row.ended_at).not.toBeNull();
    expect(Number(row.idle_fee)).toBe(0);
  });

  it('rút súng sau finished không ghi đè lý do', async () => {
    const { session } = await setupSession({ state: 'finished', finishedAt: at(0), endReason: 'user_stop', energyCost: 0 });
    await send({ status: 'idle', sessionId: session.id, powerKw: 0 }, 5);
    expect(await sessionById(session.id)).toMatchObject({ state: 'closed', end_reason: 'user_stop' });
  });
});

describe('Phí chiếm chỗ và lệnh server tự gửi', () => {
  it('phí chiếm chỗ: 15 phút ân hạn rồi 1.000đ/phút', async () => {
    const { session, driver } = await setupSession({
      state: 'finished',
      finishedAt: at(0),
      endReason: 'energy_limit',
      energyCost: 0,
    });
    await send({ status: 'idle', sessionId: session.id, powerKw: 0 }, 25.67);
    const row = await sessionById(session.id);
    expect(row.idle_minutes).toBe(10);
    expect(Number(row.idle_fee)).toBe(10000);
    const fees = (await walletRows(driver.user.id)).filter((t) => t.type === 'idle_fee');
    expect(fees.map((t) => t.amount)).toEqual([-10000]);
  });

  it('hết 15 phút ân hạn -> báo idle_fee_started 1 lần, ghi 1.000đ/phút', async () => {
    const { session } = await setupSession({ state: 'finished', finishedAt: at(0), endReason: 'user_stop', energyCost: 0 });
    const alertSpy = jest.spyOn(notify, 'alert');
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 14.95);
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 15.05);
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 15.1);
    const started = alertSpy.mock.calls.map(([a]) => a).filter((a) => a.type === 'idle_fee_started');
    expect(started).toHaveLength(1);
    expect(started[0].message).toBe('Bắt đầu tính phí chiếm chỗ 1.000đ/phút ở cổng 1');
  });

  it('phí chiếm chỗ có trần 100.000đ và được làm ví âm', async () => {
    const { session, driver } = await setupSession({
      state: 'finished',
      finishedAt: at(0),
      endReason: 'vehicle_full',
      energyCost: 0,
    });
    await send({ status: 'idle', sessionId: session.id, powerKw: 0 }, 120);
    expect(Number((await sessionById(session.id)).idle_fee)).toBe(100000);
    expect(await balanceOf(driver.user.id)).toBe(-100000);
  });

  it('pin đầy: công suất ≤ 0,1 kW 5 phút -> gửi stop vehicle_full, báo tài xế', async () => {
    const { portId, session } = await setupSession();
    const alertSpy = jest.spyOn(notify, 'alert');
    await send({ sessionId: session.id, powerKw: 0.05 }, 0);
    await send({ sessionId: session.id, powerKw: 0.05 }, 2);
    await send({ sessionId: session.id, powerKw: 0.05 }, 5);
    await send({ sessionId: session.id, powerKw: 0.05 }, 6);

    const stops = (await commandsOf(portId)).filter((c) => c.action === 'stop');
    expect(stops).toHaveLength(1);
    expect(stops[0].stop_cause).toBe('vehicle_full');
    expect(publishSpy).toHaveBeenCalledWith(
      'stations/ST01/cmd',
      expect.objectContaining({ action: 'stop', sessionId: session.id, portId: 1 }),
    );
    expect(alertSpy.mock.calls.filter(([a]) => a.type === 'vehicle_full')).toHaveLength(1);
  });

  it('đạt giới hạn mà mạch chưa ngắt -> gửi stop energy_limit', async () => {
    const { portId, session } = await setupSession({ maxEnergyKwh: 2 });
    await send({ sessionId: session.id, energyKwh: 2 }, 10);
    const stops = (await commandsOf(portId)).filter((c) => c.action === 'stop');
    expect(stops.map((c) => c.stop_cause)).toEqual(['energy_limit']);
    expect((await sessionById(session.id)).stop_requested_at).not.toBeNull();
  });

  it('phiên đã chốt mà mạch báo thêm kWh -> ghi hao hụt, gửi stop, không trừ thêm', async () => {
    const { portId, session, driver } = await setupSession({ energyKwh: 2 });
    await send({ status: 'idle', sessionId: session.id, powerKw: 0, energyKwh: 2 }, 10);
    expect((await sessionById(session.id)).state).toBe('closed');
    const before = await walletRows(driver.user.id);

    await send({ sessionId: session.id, energyKwh: 2.5 }, 11);
    await send({ sessionId: session.id, energyKwh: 2.5 }, 11.1);
    const row = await sessionById(session.id);
    expect(Number(row.unbilled_energy_kwh)).toBe(0.5);
    expect(Number(row.energy_kwh)).toBe(2);
    const pending = (await commandsOf(portId)).filter((c) => c.action === 'stop' && c.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0].stop_cause).toBe('reconcile');
    expect(await walletRows(driver.user.id)).toEqual(before);
  });

  it('sessionId lạ đang charging -> stop reconcile + alert unexpected_charging', async () => {
    const { portId } = await createStationWithPort({ online: false });
    const alertSpy = jest.spyOn(notify, 'alert');
    await send({ status: 'charging', sessionId: 999 }, 0);
    const [cmd] = await commandsOf(portId);
    expect(cmd).toMatchObject({ action: 'stop', stop_cause: 'reconcile', session_id: null });
    expect(cmd.payload.sessionId).toBe(999);
    expect(alertSpy.mock.calls.filter(([a]) => a.type === 'unexpected_charging')).toHaveLength(1);
  });
});

describe('Ack và lệnh hết hạn', () => {
  const ack = (commandId, result, reason = null, portNumber = 1) =>
    deviceCommands.handleAck('stations/ST01/ack', { commandId, portId: portNumber, result, reason }, { now: at(0.05) });

  it('ack accepted / rejected start', async () => {
    const { portId, portIds, session } = await setupSession({ state: 'starting', portsCount: 2 });
    const first = await createCmd(portId, session.id, 'start');
    expect(await ack(first.id, 'accepted')).toEqual({ commandId: first.id, result: 'accepted' });
    expect((await commandsOf(portId))[0].status).toBe('accepted');

    const other = await registerUser({ email: 'b@example.com' });
    const second = await insertSession({ portId: portIds[1], userId: other.user.id, state: 'starting', startedAt: at(0) });
    const cmd = await createCmd(portIds[1], second.id, 'start');
    await ack(cmd.id, 'rejected', 'fault', 2);
    expect(await sessionById(second.id)).toMatchObject({ state: 'cancelled', end_reason: 'start_rejected' });
    const { rows } = await pool.query('SELECT status, reject_reason FROM device_commands WHERE id = $1', [cmd.id]);
    expect(rows[0]).toEqual({ status: 'rejected', reject_reason: 'fault' });
  });

  it('mạch từ chối stop khi phiên còn starting -> huỷ theo người bấm Dừng, không trừ tiền', async () => {
    const { portId, session, driver } = await setupSession({ state: 'starting' });
    await createCmd(portId, session.id, 'start');
    const stop = await createCmd(portId, session.id, 'stop', { stopCause: 'user' });
    await ack(stop.id, 'rejected', 'wrong_session');
    expect(await sessionById(session.id)).toMatchObject({ state: 'cancelled', end_reason: 'user_stop' });
    expect(await walletRows(driver.user.id)).toHaveLength(0);
  });

  it('ack trễ hoặc lặp bị bỏ qua', async () => {
    const { portId, session } = await setupSession({ state: 'starting' });
    const cmd = await createCmd(portId, session.id, 'start');
    await deviceCommands.expireCommands({ now: afterSeconds(at(0), 11) });
    expect(await ack(cmd.id, 'accepted')).toEqual({ ignored: 'already_handled' });
    expect((await commandsOf(portId))[0].status).toBe('expired');
  });

  it('start không ack, không status trong 10 giây -> cancelled no_response', async () => {
    const { portId, session, driver } = await setupSession({ state: 'starting' });
    await createCmd(portId, session.id, 'start');
    expect(await deviceCommands.expireCommands({ now: afterSeconds(at(0), 9) })).toEqual({ expired: 0 });
    expect(await deviceCommands.expireCommands({ now: afterSeconds(at(0), 11) })).toEqual({ expired: 1 });
    expect(await sessionById(session.id)).toMatchObject({ state: 'cancelled', end_reason: 'no_response' });
    expect(await walletRows(driver.user.id)).toHaveLength(0);
  });

  it('stop hết hạn mà mạch còn gửi bản tin -> gửi lại stop, chưa chốt', async () => {
    const { portId, session } = await setupSession();
    const old = await createCmd(portId, session.id, 'stop', { stopCause: 'user', now: at(1) });
    await send({ sessionId: session.id, energyKwh: 0.1 }, 1 + 5 / 60);
    await deviceCommands.expireCommands({ now: afterSeconds(at(1), 11) });

    const cmds = await commandsOf(portId);
    expect(cmds.find((c) => c.id === old.id).status).toBe('expired');
    const fresh = cmds.filter((c) => c.status === 'pending');
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ action: 'stop', stop_cause: 'user' });
    expect((await sessionById(session.id)).state).toBe('charging');
    expect(publishSpy).toHaveBeenCalledWith('stations/ST01/cmd', expect.objectContaining({ commandId: fresh[0].id }));
  });

  it('stop hết hạn mà mạch im -> chốt theo số đo cuối, closed', async () => {
    const { portId, session } = await setupSession({ energyKwh: 1.5 });
    await createCmd(portId, session.id, 'stop', { stopCause: 'user', now: at(1) });
    await deviceCommands.expireCommands({ now: afterSeconds(at(1), 11) });
    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'closed', end_reason: 'user_stop' });
    expect(Number(row.energy_cost)).toBe(6300);
  });
});

describe('POST /sessions/:id/force-close — admin đóng phiên khi mạch mất kết nối', () => {
  const forceClose = (token, id, body) =>
    request(app).post(`/sessions/${id}/force-close`).set('Authorization', `Bearer ${token}`).send(body);

  // Phiên đang sạc, số đo cuối 2 kWh, mạch im lặng từ 30 phút trước (giờ thật vì route dùng giờ server)
  const setupLost = async () => {
    const ctx = await setupSession({ energyKwh: 2, startedAt: new Date(Date.now() - 50 * MIN), balance: 50000 });
    await pool.query("UPDATE ports SET last_seen_at = now() - interval '30 minutes' WHERE id = $1", [ctx.portId]);
    const admin = await createAdmin();
    return { ...ctx, admin };
  };

  it('force-close: cổng online và phiên không cần kiểm tra -> 409', async () => {
    const { portId, session } = await setupSession();
    await pool.query('UPDATE ports SET last_seen_at = now() WHERE id = $1', [portId]);
    const admin = await createAdmin();
    const res = await forceClose(admin.accessToken, session.id, { energyKwh: 1, note: 'x' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SESSION_ACTION_NOT_ALLOWED');
  });

  it('force-close: ngoài khoảng -> 409 kèm minEnergyKwh/maxEnergyKwh', async () => {
    const { admin, session } = await setupLost();
    const tooLow = await forceClose(admin.accessToken, session.id, { energyKwh: 1, note: 'Đọc công tơ' });
    expect(tooLow.status).toBe(409);
    expect(Object.keys(tooLow.body.error.details).sort()).toEqual(['maxEnergyKwh', 'minEnergyKwh']);
    expect(tooLow.body.error.details.minEnergyKwh).toBe(2);
    expect(tooLow.body.error.details.maxEnergyKwh).toBeCloseTo(13.05, 1); // 2 + 22 x 0.5h + 0.05

    const tooHigh = await forceClose(admin.accessToken, session.id, { energyKwh: 999, note: 'Đọc công tơ' });
    expect(tooHigh.status).toBe(409);
    const { maxEnergyKwh } = tooHigh.body.error.details;
    expect(tooHigh.body.error.message).toBe(`Số kWh phải từ 2 đến ${String(maxEnergyKwh).replace('.', ',')}`);
  });

  it('force-close hợp lệ -> manual_close, trừ ví, audit; đối tác -> 403', async () => {
    const { admin, owner, session, driver } = await setupLost();
    const forbidden = await forceClose(owner.accessToken, session.id, { energyKwh: 5, note: 'x' });
    expect(forbidden.status).toBe(403);

    const res = await forceClose(admin.accessToken, session.id, { energyKwh: 5, note: 'Đọc công tơ tại trạm' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ endReason: 'manual_close', energyKwh: 5, cost: 21000 });
    expect(await balanceOf(driver.user.id)).toBe(50000 - 21000);
    const { rows } = await pool.query("SELECT detail FROM audit_logs WHERE action = 'session.force_close'");
    expect(rows[0].detail).toMatchObject({ energyBefore: 2, energyKwh: 5 });
  });

  it('force-close sau khi phiên đã chốt -> 409, không trừ 2 lần', async () => {
    const { admin, session, driver } = await setupLost();
    expect((await forceClose(admin.accessToken, session.id, { energyKwh: 4, note: 'x' })).status).toBe(200);
    const again = await forceClose(admin.accessToken, session.id, { energyKwh: 4, note: 'x' });
    expect(again.status).toBe(409);
    expect((await walletRows(driver.user.id)).filter((t) => t.type === 'charge')).toHaveLength(1);
  });
});

describe('Job phiên mất tín hiệu / starting bị kẹt', () => {
  const twoHoursAgo = () => Date.now() - 120 * MIN;

  it('mất tín hiệu quá 30 phút -> lost_signal, needsReview', async () => {
    const { portId, session } = await setupSession({ startedAt: new Date(Date.now() - 60 * MIN) });
    await pool.query("UPDATE ports SET last_seen_at = now() - interval '31 minutes' WHERE id = $1", [portId]);
    const result = await runSessionJobs({ now: new Date(), startedAt: twoHoursAgo(), brokerConnectedSince: twoHoursAgo() });
    expect(result.lostSignal).toEqual([session.id]);
    expect(await sessionById(session.id)).toMatchObject({ state: 'closed', end_reason: 'lost_signal', needs_review: true });
  });

  it('mất tín hiệu khi đang chờ rút súng -> tính phí tới bản tin cuối', async () => {
    const { portId, session } = await setupSession({
      state: 'finished',
      startedAt: new Date(Date.now() - 90 * MIN),
      finishedAt: new Date(Date.now() - 60 * MIN),
      endReason: 'energy_limit',
      energyCost: 0,
    });
    const { rows } = await pool.query(
      "UPDATE ports SET last_seen_at = now() - interval '31 minutes' WHERE id = $1 RETURNING last_seen_at",
      [portId],
    );
    await runSessionJobs({ now: new Date(), startedAt: twoHoursAgo(), brokerConnectedSince: twoHoursAgo() });
    const row = await sessionById(session.id);
    expect(row.state).toBe('closed');
    expect(new Date(row.ended_at).getTime()).toBe(new Date(rows[0].last_seen_at).getTime());
    expect(row.idle_minutes).toBe(14);
  });

  it('không tự chốt khi backend mới khởi động dưới 30 phút', async () => {
    const { portId, session } = await setupSession({ startedAt: new Date(Date.now() - 60 * MIN) });
    await pool.query("UPDATE ports SET last_seen_at = now() - interval '31 minutes' WHERE id = $1", [portId]);
    const result = await runSessionJobs({
      now: new Date(),
      startedAt: Date.now() - 10 * MIN,
      brokerConnectedSince: twoHoursAgo(),
    });
    expect(result.lostSignal).toEqual([]);
    expect((await sessionById(session.id)).state).toBe('charging');
  });

  it('phiên starting kẹt quá 150 giây (lệnh đã accepted) -> no_response', async () => {
    const { portId, session } = await setupSession({ state: 'starting', startedAt: new Date(Date.now() - 200 * 1000) });
    const cmd = await createCmd(portId, session.id, 'start', { now: new Date(Date.now() - 200 * 1000) });
    await pool.query("UPDATE device_commands SET status = 'accepted' WHERE id = $1", [cmd.id]);
    const result = await runSessionJobs({ now: new Date(), startedAt: twoHoursAgo(), brokerConnectedSince: twoHoursAgo() });
    expect(result.staleStarting).toEqual([session.id]);
    expect(await sessionById(session.id)).toMatchObject({ state: 'cancelled', end_reason: 'no_response' });
  });
});

describe('Ngưỡng dao động công suất theo cổng', () => {
  it('ngưỡng dao động theo công suất cổng 60 kW (9 kW)', async () => {
    const { portId } = await createStationWithPort({ online: false, powers: [60] });
    await send({ powerKw: 30 }, 0);
    await send({ powerKw: 36 }, 0.1);
    await send({ powerKw: 30 }, 0.2);
    await send({ powerKw: 36 }, 0.3);
    await send({ powerKw: 30 }, 0.4);
    const { rows } = await pool.query("SELECT * FROM incidents WHERE port_id = $1 AND type = 'power_unstable'", [portId]);
    expect(rows).toHaveLength(0);
  });
});

describe('Watchdog cổng mất kết nối', () => {
  const longAgo = Date.now() - 60 * MIN;

  it('cổng im > 60s -> offline, mở sự cố, chưa gắn needsReview cho phiên đang mở; thiết bị gửi lại -> phục hồi', async () => {
    const { portId } = await createStationWithPort();
    const driver = await registerUser();
    const opened = await insertSession({ portId, userId: driver.user.id, state: 'charging' });
    await send({ energyKwh: 0.2, sessionId: opened.id }, 1);
    const before = (await sessionsOf(portId))[0].needs_review;
    const now = new Date(at(1).getTime() + 2 * MIN);
    expect(await runWatchdog({ now, startedAt: longAgo, brokerConnectedSince: longAgo })).toEqual([portId]);

    const [session] = await sessionsOf(portId);
    expect(session.needs_review).toBe(before); // LUONG 8.8: watchdog không gắn needsReview, chỉ job 30 phút gắn
    expect(session.ended_at).toBeNull(); // không tự đóng
    // chạy lại không mở thêm sự cố
    expect(await runWatchdog({ now, startedAt: longAgo, brokerConnectedSince: longAgo })).toEqual([]);

    await send({ energyKwh: 0.4, sessionId: opened.id }, 4);
    const { rows } = await pool.query("SELECT * FROM incidents WHERE port_id = $1 AND type = 'offline'", [portId]);
    expect(rows).toHaveLength(1);
    expect(rows[0].recovered_at).not.toBeNull();
  });

  it('BUG-14: cổng offline > 60s chỉ mở sự cố; có mạng lại thì phiên tính tiền bình thường, không needsReview', async () => {
    const { portId, session, driver } = await setupSession({ balance: 30000 });
    await send({ sessionId: session.id, energyKwh: 0.5 }, 5);
    expect(await runWatchdog({ now: at(7), startedAt: longAgo, brokerConnectedSince: longAgo })).toEqual([portId]);
    expect((await sessionById(session.id)).needs_review).toBe(false);

    await send({ sessionId: session.id, energyKwh: 1 }, 8);
    await send({ status: 'finished', sessionId: session.id, stopReason: 'energy_limit', powerKw: 0, energyKwh: 1 }, 9);
    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'finished', end_reason: 'energy_limit', needs_review: false });
    expect(Number(row.energy_cost)).toBe(4200);
    expect(await balanceOf(driver.user.id)).toBe(25800);
  });

  it('không đánh offline oan: 90s đầu sau khi khởi động, khi backend mất broker, cổng chưa từng gửi', async () => {
    const station = await createStationWithPort({ online: false });
    await pool.query("UPDATE ports SET last_seen_at = now() - interval '5 minutes' WHERE id = $1", [station.portId]);
    const neverSeen = await createStationWithPort({ code: 'ST02', online: false });
    const now = new Date();

    expect(await runWatchdog({ now, startedAt: now.getTime() - 30 * 1000, brokerConnectedSince: longAgo })).toEqual([]);
    expect(await runWatchdog({ now, startedAt: longAgo, brokerConnectedSince: null })).toEqual([]);
    expect(await runWatchdog({ now, startedAt: longAgo, brokerConnectedSince: now.getTime() - 10 * 1000 })).toEqual([]);
    const ids = await runWatchdog({ now, startedAt: longAgo, brokerConnectedSince: longAgo });
    expect(ids).toEqual([station.portId]);
    expect(ids).not.toContain(neverSeen.portId);
  });
});

describe('Lỗi tiền từ báo cáo QA 22/12', () => {
  const sec = (seconds) => seconds / 60;
  const stopsOf = async (portId) => (await commandsOf(portId)).filter((c) => c.action === 'stop');
  const markStopRequested = (sessionId, when) =>
    pool.query('UPDATE charging_sessions SET stop_requested_at = $2 WHERE id = $1', [sessionId, when]);

  it('BUG-01: dừng lúc starting mà mạch báo 100 kWh sau vài giây -> không trừ quá số tiền chọn, needsReview', async () => {
    const { portId, session, driver } = await setupSession({
      state: 'starting',
      balance: 25000,
      amountLimit: 1000,
      maxEnergyKwh: 0.238,
    });
    await createCmd(portId, session.id, 'stop', { stopCause: 'user' });
    await send({ status: 'idle', sessionId: session.id, stopReason: 'remote_stop', powerKw: 0, energyKwh: 100 }, sec(5));

    const row = await sessionById(session.id);
    expect(Number(row.energy_cost)).toBeLessThanOrEqual(1000);
    expect(row.needs_review).toBe(true);
    expect(await balanceOf(driver.user.id)).toBeGreaterThanOrEqual(24000);
    const charges = (await walletRows(driver.user.id)).filter((t) => t.type === 'charge');
    for (const t of charges) expect(t.amount).toBeGreaterThanOrEqual(-1000);
  });

  it('BUG-01: kWh tăng hợp lý nhưng vượt max_energy_kwh -> chỉ tính tới giới hạn, phần dư ghi hao hụt', async () => {
    const { portId, session, driver } = await setupSession({
      state: 'starting',
      balance: 25000,
      amountLimit: 1000,
      maxEnergyKwh: 0.238,
    });
    await createCmd(portId, session.id, 'stop', { stopCause: 'user' });
    await send({ status: 'idle', sessionId: session.id, stopReason: 'remote_stop', powerKw: 0, energyKwh: 0.5 }, 2);

    const row = await sessionById(session.id);
    expect(Number(row.energy_kwh)).toBe(0.238);
    expect(Number(row.energy_cost)).toBe(1000);
    expect(Number(row.unbilled_energy_kwh)).toBe(0.262);
    expect(await balanceOf(driver.user.id)).toBe(24000);
  });

  it('BUG-01: dừng lúc starting với 0,2 kWh hợp lệ -> chốt 0,2 kWh bình thường', async () => {
    const { portId, session, driver } = await setupSession({ state: 'starting', balance: 25000 });
    await createCmd(portId, session.id, 'stop', { stopCause: 'user' });
    await send({ status: 'idle', sessionId: session.id, stopReason: 'remote_stop', powerKw: 0, energyKwh: 0.2 }, 1);

    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'closed', end_reason: 'user_stop', needs_review: false });
    expect(Number(row.energy_kwh)).toBe(0.2);
    expect(Number(row.energy_cost)).toBe(840);
    expect(await balanceOf(driver.user.id)).toBe(24160);
  });

  it('BUG-02/12: bấm Dừng khi trụ chờ cắm, heartbeat idle không nuốt lệnh stop; hết hạn -> user_stop; cắm súng sau đó -> stop reconcile', async () => {
    const { portId, session, driver } = await setupSession({ state: 'starting', balance: 30000 });
    const start = await createCmd(portId, session.id, 'start');
    await deviceCommands.handleAck('stations/ST01/ack', { commandId: start.id, portId: 1, result: 'accepted' }, { now: at(sec(1)) });
    await send({ status: 'idle', sessionId: session.id, powerKw: 0 }, sec(2));

    const stop = await createCmd(portId, session.id, 'stop', { stopCause: 'user', now: at(sec(3)) });
    await markStopRequested(session.id, at(sec(3)));
    await send({ status: 'idle', sessionId: session.id, powerKw: 0 }, sec(7));
    expect((await commandsOf(portId)).find((c) => c.id === stop.id).status).toBe('pending');

    await deviceCommands.expireCommands({ now: at(sec(14)) });
    expect((await commandsOf(portId)).find((c) => c.id === stop.id).status).toBe('expired');
    expect(await sessionById(session.id)).toMatchObject({ state: 'cancelled', end_reason: 'user_stop' });

    await send({ status: 'charging', sessionId: session.id, powerKw: 7.4, energyKwh: 0 }, sec(19));
    const pending = (await stopsOf(portId)).filter((c) => c.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0].stop_cause).toBe('reconcile');
    expect(await balanceOf(driver.user.id)).toBe(30000);
    expect(await walletRows(driver.user.id)).toHaveLength(1);
  });

  it('BUG-02: idle/plugged kèm stopReason vẫn là bằng chứng mạch đã thực hiện stop', async () => {
    const { portId, session } = await setupSession({ state: 'starting' });
    const stop = await createCmd(portId, session.id, 'stop', { stopCause: 'user' });
    await send({ status: 'plugged', sessionId: session.id, stopReason: 'remote_stop', powerKw: 0, energyKwh: 0 }, sec(4));
    expect((await commandsOf(portId)).find((c) => c.id === stop.id).status).toBe('accepted');
    expect(await sessionById(session.id)).toMatchObject({ state: 'cancelled', end_reason: 'user_stop' });
  });

  it('BUG-02: stop chưa hết hạn mà mạch báo charging -> phiên charging, không tạo stop trùng', async () => {
    const { portId, session } = await setupSession({ state: 'starting' });
    await createCmd(portId, session.id, 'start');
    await createCmd(portId, session.id, 'stop', { stopCause: 'user', now: at(sec(2)) });
    await markStopRequested(session.id, at(sec(2)));
    await send({ status: 'charging', sessionId: session.id, energyKwh: 0 }, sec(5));

    expect((await sessionById(session.id)).state).toBe('charging');
    const stops = await stopsOf(portId);
    expect(stops).toHaveLength(1);
    expect(stops[0].status).toBe('pending');
  });

  it.each(['accepted', 'expired'])(
    'BUG-02: lệnh stop đã %s mà phiên starting nhận charging -> gửi lại stop theo nguyên nhân cũ',
    async (oldStatus) => {
      const { portId, session } = await setupSession({ state: 'starting' });
      await createCmd(portId, session.id, 'start');
      const old = await createCmd(portId, session.id, 'stop', { stopCause: 'staff', now: at(sec(2)) });
      await markStopRequested(session.id, at(sec(2)));
      await pool.query('UPDATE device_commands SET status = $2 WHERE id = $1', [old.id, oldStatus]);
      await send({ status: 'charging', sessionId: session.id, energyKwh: 0 }, sec(16));

      expect((await sessionById(session.id)).state).toBe('charging');
      const pending = (await stopsOf(portId)).filter((c) => c.status === 'pending');
      expect(pending).toHaveLength(1);
      expect(pending[0].stop_cause).toBe('staff');
      expect(publishSpy).toHaveBeenCalledWith('stations/ST01/cmd', expect.objectContaining({ commandId: pending[0].id }));
    },
  );

  it('BUG-12: stop của đối tác hết hạn khi phiên còn starting -> staff_stop; start hết hạn vẫn no_response', async () => {
    const { portId, portIds, session } = await setupSession({ state: 'starting', portsCount: 2 });
    await createCmd(portId, session.id, 'stop', { stopCause: 'staff' });
    const other = await registerUser({ email: 'b@example.com' });
    const second = await insertSession({ portId: portIds[1], userId: other.user.id, state: 'starting', startedAt: at(0) });
    await createCmd(portIds[1], second.id, 'start');

    await deviceCommands.expireCommands({ now: afterSeconds(at(0), 11) });
    expect(await sessionById(session.id)).toMatchObject({ state: 'cancelled', end_reason: 'staff_stop' });
    expect(await sessionById(second.id)).toMatchObject({ state: 'cancelled', end_reason: 'no_response' });
  });

  it('BUG-12: phiên starting kẹt mà người dùng đã bấm Dừng -> job huỷ user_stop', async () => {
    const twoHoursAgo = Date.now() - 120 * MIN;
    const past = new Date(Date.now() - 200 * 1000);
    const { portId, session } = await setupSession({ state: 'starting', startedAt: past, stopRequestedAt: past });
    const start = await createCmd(portId, session.id, 'start', { now: past });
    const stop = await createCmd(portId, session.id, 'stop', { stopCause: 'user', now: past });
    await createCmd(portId, session.id, 'stop', { stopCause: 'reconcile', now: new Date(past.getTime() + 1000) });
    await pool.query("UPDATE device_commands SET status = 'accepted' WHERE id = ANY($1)", [[start.id, stop.id]]);

    const result = await runSessionJobs({ now: new Date(), startedAt: twoHoursAgo, brokerConnectedSince: twoHoursAgo });
    expect(result.staleStarting).toEqual([session.id]);
    expect(await sessionById(session.id)).toMatchObject({ state: 'cancelled', end_reason: 'user_stop' });
  });

  it.each([
    ['không kèm sessionId', null],
    ['kèm sessionId', 'own'],
  ])('BUG-03: trụ mất mạng lúc chờ rút súng, rút súng (%s) -> phí tính tới bản tin cuối', async (_label, idMode) => {
    const { session, driver } = await setupSession({
      state: 'finished',
      finishedAt: at(0),
      endReason: 'user_stop',
      energyCost: 0,
    });
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 20);
    await send({ status: 'idle', sessionId: idMode ? session.id : null, powerKw: 0 }, 40);

    const row = await sessionById(session.id);
    expect(row.state).toBe('closed');
    expect(row.idle_minutes).toBe(5);
    expect(Number(row.idle_fee)).toBe(5000);
    expect(new Date(row.ended_at).getTime()).toBe(at(20).getTime());
    const fees = (await walletRows(driver.user.id)).filter((t) => t.type === 'idle_fee');
    expect(fees.map((t) => t.amount)).toEqual([-5000]);
  });

  it('BUG-03: bản tin đều 5 giây -> phí vẫn tính tới lúc rút súng', async () => {
    const { session } = await setupSession({
      state: 'finished',
      finishedAt: at(0),
      endReason: 'user_stop',
      energyCost: 0,
    });
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 25.67 - sec(5));
    await send({ status: 'idle', sessionId: null, powerKw: 0 }, 25.67);

    const row = await sessionById(session.id);
    expect(row.idle_minutes).toBe(10);
    expect(Number(row.idle_fee)).toBe(10000);
    expect(new Date(row.ended_at).getTime()).toBe(at(25.67).getTime());
  });
});

describe('Phiên chạy qua mốc đổi giá', () => {
  const PRICES = { offPeak: 3200, normal: 4200, peak: 6200 };
  // Giờ Việt Nam, thứ 4
  const vn = (time) => new Date(`2026-12-23T${time.length === 5 ? `${time}:00` : time}+07:00`);
  const setup = async (startedAt, { powers, ...fields } = {}) => {
    const { portId } = await createStationWithPort({ online: false, ...(powers ? { powers } : {}) });
    const driver = await registerUser();
    await setBalance(driver.user.id, 100000);
    const session = await insertSession({
      portId, userId: driver.user.id, state: 'charging', startedAt: vn(startedAt), prices: PRICES, ...fields,
    });
    const device = (time, payload) =>
      engine.handleMessage(
        'stations/ST01/status',
        { stationId: 'ST01', portId: 1, status: 'charging', sessionId: session.id, stopReason: null, powerKw: 20,
          temperature: 30, timestamp: null, ...payload },
        { now: vn(time) },
      );
    const view = async () => toChargingSession(await sessionById(session.id));
    return { driver, session, portId, device, view };
  };

  it('17:20 -> 17:50: 10 phút đầu giá thường, 20 phút sau giá cao điểm', async () => {
    const { driver, device, view } = await setup('17:20');
    await device('17:20', { energyKwh: 0 });
    await device('17:50', { energyKwh: 9 });
    const bands = [
      { band: 'normal', pricePerKwh: 4200, energyKwh: 3, cost: 12600 },
      { band: 'peak', pricePerKwh: 6200, energyKwh: 6, cost: 37200 },
    ];
    expect(await view()).toMatchObject({ state: 'charging', energyKwh: 9, energyCost: null, energyBands: bands });
    await device('17:50', { status: 'finished', stopReason: 'energy_limit', energyKwh: 9 });
    expect(await view()).toMatchObject({ energyCost: 49800, energyBands: bands });
    expect(await balanceOf(driver.user.id)).toBe(50200);
  });

  it('giá tăng: đủ số tiền thì server gửi stop một lần, không trừ quá, phần dư ghi hao hụt', async () => {
    // 21.000đ mua 5 kWh giá thường. 2 kWh trước 17:30 hết 8.400đ, còn 12.600đ mua 2,032 kWh giá 6.200đ
    const { driver, portId, device, view } = await setup('17:24', { amountLimit: 21000, maxEnergyKwh: 5 });
    await device('17:30', { energyKwh: 2 });
    await device('17:36', { energyKwh: 4 });
    expect(await commandsOf(portId)).toHaveLength(0);
    await device('17:37', { energyKwh: 4.3 });
    await device('17:38', { energyKwh: 4.6 });
    const commands = await commandsOf(portId);
    expect(commands.map((c) => [c.action, c.stop_cause])).toEqual([['stop', 'energy_limit']]);

    await device('17:39', { status: 'finished', stopReason: 'remote_stop', energyKwh: 4.7 });
    const session = await view();
    expect(session).toMatchObject({ state: 'finished', endReason: 'energy_limit', energyKwh: 4.032, needsReview: false });
    expect(session.energyCost).toBe(20998);
    expect(Number((await sessionById(session.id)).unbilled_energy_kwh)).toBeCloseTo(0.668, 3);
    expect(await balanceOf(driver.user.id)).toBe(79002);
  });

  it('giá giảm: mạch dừng ở số kWh tính lúc đầu, khách trả ít hơn số đã chọn', async () => {
    const { device, view } = await setup('22:20', { unitPrice: 6200, amountLimit: 31000, maxEnergyKwh: 5 });
    await device('22:20', { energyKwh: 0 });
    await device('22:40', { energyKwh: 5 });
    await device('22:40', { status: 'finished', stopReason: 'energy_limit', energyKwh: 5 });
    expect(await view()).toMatchObject({ energyKwh: 5, energyCost: 26000 });
  });

  it('trụ mất mạng 17:15, tự ngắt 17:25, nối lại 17:44 -> toàn bộ tính giá trước 17:30', async () => {
    const { device, view } = await setup('17:15');
    await device('17:15', { energyKwh: 0 });
    await device('17:44', { status: 'finished', stopReason: 'offline_timeout', energyKwh: 3.6 });
    expect(await view()).toMatchObject({
      energyCost: 15120,
      energyBands: [{ band: 'normal', pricePerKwh: 4200, energyKwh: 3.6, cost: 15120 }],
    });
  });

  it('server mất bản tin cả giờ mà trụ vẫn sạc -> chia theo thời gian, vẫn không quá số tiền', async () => {
    const { device, view } = await setup('17:00', { amountLimit: 100000, maxEnergyKwh: 23.809 });
    await device('17:00', { energyKwh: 0 });
    await device('18:00', { energyKwh: 21 });
    await device('18:00', { status: 'finished', stopReason: 'energy_limit', energyKwh: 21 });
    const session = await view();
    expect(session.energyKwh).toBe(19.23); // 100.000đ ÷ giá trung bình 5.200đ
    expect(session.energyCost).toBeLessThanOrEqual(100000);
    expect(session.energyCost).toBeGreaterThan(99980);
    expect(session.energyBands.reduce((sum, b) => sum + b.cost, 0)).toBe(session.energyCost);
  });

  it('120 kW mất mạng 17:20, 17:49:50 mới báo rút súng 18 kWh -> toàn bộ giá thường', async () => {
    const { device, view } = await setup('17:10', { powers: [120] });
    await device('17:20', { powerKw: 120, energyKwh: 0 });
    await device('17:49:50', { status: 'idle', stopReason: 'unplugged', powerKw: 0, energyKwh: 18 });
    expect(await view()).toMatchObject({
      state: 'closed',
      energyBands: [{ band: 'normal', pricePerKwh: 4200, energyKwh: 18, cost: 75600 }],
    });
  });

  it('22 kW mất mạng 22:24, 22:49 mới báo đủ 1,612 kWh -> toàn bộ giá cao điểm', async () => {
    const { device, view } = await setup('22:20', { maxEnergyKwh: 1.612 });
    await device('22:24', { powerKw: 22, energyKwh: 0 });
    await device('22:49', { status: 'finished', stopReason: 'energy_limit', powerKw: 0, energyKwh: 1.612 });
    const { energyBands } = await view();
    expect(energyBands.map((b) => [b.band, b.energyKwh])).toEqual([['peak', 1.612]]);
  });

  it('server mất bản tin 17:00-18:00 mà trụ vẫn sạc 21 kWh -> không dồn hết vào 10 phút đầu', async () => {
    const { device, view } = await setup('16:55', { powers: [22], amountLimit: 200000 });
    await device('17:00', { powerKw: 22, energyKwh: 0 });
    await device('18:00', { status: 'finished', stopReason: 'energy_limit', powerKw: 0, energyKwh: 21 });
    // 21 kWh ở 22 kW hết 57 phút 16 giây, 30 phút đầu là giá thường (Wh lẻ dồn vào khung rẻ)
    const { energyBands } = await view();
    expect(energyBands.map((b) => [b.band, b.energyKwh])).toEqual([['normal', 11.001], ['peak', 9.999]]);
  });

  it('heartbeat 17:29:20 trước lúc bắt đầu phiên 17:30:05 -> không kéo điện về giá thường', async () => {
    const { portId, device, view } = await setup('17:30:05', { powers: [60] });
    await pool.query('UPDATE ports SET last_seen_at = $2 WHERE id = $1', [portId, vn('17:29:20')]);
    await device('17:30:25', { powerKw: 60, energyKwh: 0.33 });
    const { energyBands } = await view();
    expect(energyBands.map((b) => [b.band, b.energyKwh])).toEqual([['peak', 0.33]]);
  });
});

describe('Lỗi từ đợt test 23/12', () => {
  const sec = (seconds) => seconds / 60;
  const kwh = (value) => Math.round(value * 1000) / 1000;
  const stopsOf = async (portId) => (await commandsOf(portId)).filter((c) => c.action === 'stop');

  it('120 kW, một bản tin tới trễ 2 giây -> không bản tin nào bị bỏ', async () => {
    const { session } = await setupSession({ powers: [120] });
    await send({ sessionId: session.id, powerKw: 120, energyKwh: 0 }, 0);
    for (let i = 1; i <= 12; i += 1) {
      const reported = kwh(i * 0.167);
      await send({ sessionId: session.id, powerKw: 120, energyKwh: reported }, sec(i * 5 + (i === 5 ? 2 : 0)));
      expect(Number((await sessionById(session.id)).energy_kwh)).toBe(reported);
    }
    expect((await sessionById(session.id)).needs_review).toBe(false);
  });

  it('60 kW, một bản tin nhầm 50 kWh -> các bản tin đúng sau đó vẫn được nhận', async () => {
    const { session } = await setupSession({ powers: [60] });
    await send({ sessionId: session.id, powerKw: 60, energyKwh: 0 }, 0);
    for (let i = 1; i <= 12; i += 1) {
      const wrong = i === 6;
      await send({ sessionId: session.id, powerKw: 60, energyKwh: wrong ? 50 : kwh(i * 0.083) }, sec(i * 5));
      expect(Number((await sessionById(session.id)).energy_kwh)).toBe(kwh((wrong ? i - 1 : i) * 0.083));
    }
    expect((await sessionById(session.id)).needs_review).toBe(true);
  });

  it.each([
    ['kèm sessionId', 'own'],
    ['không kèm sessionId', null],
  ])('trụ lỗi lúc chờ rút súng (%s) -> đóng ngay, phí tính tới lúc lỗi', async (_label, idMode) => {
    const { session, driver } = await setupSession({
      state: 'finished', finishedAt: at(0), endReason: 'user_stop', energyCost: 0, balance: 50000,
    });
    const alertSpy = jest.spyOn(notify, 'alert');
    const sessionId = idMode ? session.id : null;
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 14.95);
    await send({ status: 'plugged', sessionId: session.id, powerKw: 0 }, 19.95);
    alertSpy.mockClear();
    await send({ status: 'fault', sessionId, stopReason: 'fault', powerKw: 0 }, 20);

    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'closed', end_reason: 'user_stop', idle_minutes: 5 });
    expect(new Date(row.ended_at).getTime()).toBe(at(20).getTime());
    expect(await balanceOf(driver.user.id)).toBe(45000);
    expect(alertSpy.mock.calls.filter(([a]) => a.type === 'idle_fee_started')).toHaveLength(0);
    const { rows: open } = await pool.query('SELECT 1 FROM charging_sessions WHERE user_id = $1 AND ended_at IS NULL', [
      driver.user.id,
    ]);
    expect(open).toHaveLength(0);

    await send({ status: 'idle', sessionId, powerKw: 0 }, 140);
    expect(await sessionById(session.id)).toMatchObject({ state: 'closed', idle_minutes: 5 });
    expect(await balanceOf(driver.user.id)).toBe(45000);
  });

  it('đang sạc mà trụ lỗi -> closed, đã trừ tiền điện, không phí chiếm chỗ', async () => {
    const { session, driver } = await setupSession({ balance: 50000 });
    await send({ sessionId: session.id, energyKwh: 1 }, 5);
    await send({ status: 'fault', sessionId: session.id, stopReason: 'fault', powerKw: 0, energyKwh: 1 }, 5.1);
    const row = await sessionById(session.id);
    expect(row).toMatchObject({ state: 'closed', end_reason: 'device_fault' });
    expect(row.ended_at).not.toBeNull();
    expect(Number(row.energy_cost)).toBe(4200);
    expect(Number(row.idle_fee)).toBe(0);
    expect(await balanceOf(driver.user.id)).toBe(45800);
  });

  it('đã bấm Dừng, lệnh stop đã accepted mà mạch vẫn charging -> gửi lại đúng 1 lệnh', async () => {
    const { portId, session } = await setupSession({ stopRequestedAt: at(1) });
    const old = await createCmd(portId, session.id, 'stop', { stopCause: 'user', now: at(1) });
    await pool.query("UPDATE device_commands SET status = 'accepted' WHERE id = $1", [old.id]);

    await send({ sessionId: session.id, energyKwh: 0.1 }, 1.1);
    let stops = await stopsOf(portId);
    expect(stops.map((c) => [c.status, c.stop_cause])).toEqual([['accepted', 'user'], ['pending', 'user']]);
    await send({ sessionId: session.id, energyKwh: 0.1 }, 1.15);
    stops = await stopsOf(portId);
    expect(stops).toHaveLength(2);
  });

  it('phiên đã huỷ mà mạch báo finished 3,6 kWh -> ghi hao hụt, ví không đổi', async () => {
    const { session, driver } = await setupSession({ state: 'cancelled', balance: 30000 });
    await pool.query("UPDATE charging_sessions SET ended_at = $2, end_reason = 'no_response' WHERE id = $1", [
      session.id,
      at(0.2),
    ]);
    await send({ status: 'finished', sessionId: session.id, stopReason: 'offline_timeout', powerKw: 0, energyKwh: 3.6 }, 15);
    const row = await sessionById(session.id);
    expect(row.state).toBe('cancelled');
    expect(Number(row.unbilled_energy_kwh)).toBe(3.6);
    expect(await balanceOf(driver.user.id)).toBe(30000);
  });

  it('đang sạc nhận idle kèm energy_limit -> closed, giữ lý do energy_limit', async () => {
    const { session } = await setupSession();
    await send({ sessionId: session.id, energyKwh: 1 }, 5);
    await send({ status: 'idle', sessionId: session.id, stopReason: 'energy_limit', powerKw: 0, energyKwh: 1 }, 5.1);
    expect(await sessionById(session.id)).toMatchObject({ state: 'closed', end_reason: 'energy_limit' });
  });

  it('đóng tay phiên từng bị bỏ số điện -> admin nhập được số thật dù cổng còn online', async () => {
    const { portId, session } = await setupSession({ energyKwh: 2, startedAt: new Date(Date.now() - 50 * MIN) });
    await pool.query("UPDATE charging_sessions SET needs_review = true, energy_at = now() - interval '30 minutes' WHERE id = $1", [
      session.id,
    ]);
    await pool.query('UPDATE ports SET last_seen_at = now() WHERE id = $1', [portId]);
    const admin = await createAdmin();
    const res = await request(app)
      .post(`/sessions/${session.id}/force-close`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ energyKwh: 10, note: 'Đọc công tơ' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ endReason: 'manual_close', energyKwh: 10, cost: 42000 });
  });
});
