const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const engine = require('../src/services/sessionEngine');
const publisher = require('../src/services/mqttPublisher');
const { applyTransaction } = require('../src/services/wallet');
const { createStationWithPort, registerUser, resetDb, useFlatPrices } = require('./helpers');

// Đi hết luồng qua API và bản tin mạch: giữ trụ → sạc → rút súng → chia tiền.
// Từng luật riêng nằm ở bookings.test.js, holds.test.js, reports.test.js.

let publishSpy;
beforeEach(async () => {
  await resetDb();
  await useFlatPrices();
  publishSpy = jest.spyOn(publisher, 'publish').mockReturnValue(true);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await resetDb();
  await pool.end();
});

const MIN = 60 * 1000;
const auth = (user) => ({ Authorization: `Bearer ${user.accessToken}` });
const driverWith = async (email, balance) => {
  const driver = await registerUser({ email });
  await withTransaction((client) =>
    applyTransaction(client, { userId: driver.user.id, type: 'adjustment', amount: balance }),
  );
  return driver;
};
const hold = (user, portId) => request(app).post('/bookings').set(auth(user)).send({ portId });
const start = (user, amountLimit) =>
  request(app).post('/sessions').set(auth(user)).send({ portCode: 'ST01-1', amountLimit });

it('A giữ trụ -> B bị chặn -> A sạc 10 kWh, rút súng -> đối tác được chia 18% -> A giữ lại được', async () => {
  const { portId, stationId, owner } = await createStationWithPort();
  const a = await driverWith('a@example.com', 100000);
  const b = await driverWith('b@example.com', 100000);
  const t0 = Date.now();
  const device = (minutes, fields) =>
    engine.handleMessage(
      'stations/ST01/status',
      { stationId: 'ST01', portId: 1, stopReason: null, powerKw: 0, temperature: 30, timestamp: null, ...fields },
      { now: new Date(t0 + minutes * MIN) },
    );

  const held = await hold(a, portId);
  expect(held.status).toBe(201);
  expect((await hold(b, portId)).body.error.code).toBe('BOOKING_CONFLICT');
  expect((await start(b, 42000)).body.error.code).toBe('PORT_RESERVED');

  // Cổng 22 kW: 4.200đ/kWh, 42.000đ mua được 10 kWh
  const started = await start(a, 42000);
  expect(started.status).toBe(201);
  const sessionId = started.body.data.id;
  expect(started.body.data).toMatchObject({ state: 'starting', maxEnergyKwh: 10 });
  expect(publishSpy.mock.calls.map(([, payload]) => payload.action)).toEqual(['reserve', 'start']);

  await device(1, { status: 'charging', sessionId, powerKw: 22, energyKwh: 0 });
  expect((await request(app).get('/bookings/me').set(auth(a))).body.data[0].status).toBe('completed');
  await device(31, { status: 'finished', sessionId, stopReason: 'energy_limit', energyKwh: 10 });
  await device(32, { status: 'idle', sessionId, energyKwh: 10 });

  const session = (await request(app).get(`/sessions/${sessionId}`).set(auth(a))).body.data;
  expect(session).toMatchObject({ state: 'closed', energyKwh: 10, cost: 42000, idleFee: 0 });
  expect((await request(app).get('/wallet').set(auth(a))).body.data.balance).toBe(58000);
  const mine = (await request(app).get('/bookings/me').set(auth(a))).body.data;
  expect(mine.map((x) => [x.id, x.status])).toEqual([[held.body.data.id, 'completed']]);

  const report = (await request(app).get('/reports/revenue').set(auth(owner))).body.data;
  expect(report).toMatchObject({ totalRevenue: 42000, partnerShare: 7560, companyShare: 34440 });
  expect(report.byStation).toEqual([
    { stationId, stationName: 'Trạm test', revenue: 42000, energyKwh: 10, partnerShare: 7560, companyShare: 34440 },
  ]);

  expect((await hold(a, portId)).status).toBe(201);
});
