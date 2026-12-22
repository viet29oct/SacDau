const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const { applyTransaction } = require('../src/services/wallet');
const notify = require('../src/services/notify');
const { createAdmin, createStationWithPort, insertSession, registerUser, resetDb, simulateIpn } = require('./helpers');

beforeEach(resetDb);
afterEach(() => jest.restoreAllMocks());
afterAll(() => pool.end());

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const setBalance = (userId, amount) =>
  withTransaction((client) => applyTransaction(client, { userId, type: 'adjustment', amount }));
const balanceOf = async (userId) =>
  (await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [userId])).rows[0].wallet_balance;
const topup = (token, amount) => request(app).post('/wallet/topup').set(auth(token)).send({ amount });
const paymentById = async (id) => (await pool.query('SELECT * FROM payments WHERE id = $1', [id])).rows[0];

// Tài xế tạo giao dịch nạp qua API, trả dòng payment để giả lập IPN
const createTopup = async (driver, amount = 50000) => {
  const res = await topup(driver.accessToken, amount);
  expect(res.status).toBe(201);
  return paymentById(res.body.data.paymentId);
};

describe('GET /wallet, POST /wallet/topup', () => {
  it('GET /wallet trả số dư, mức nạp và giao dịch', async () => {
    const driver = await registerUser();
    const res = await request(app).get('/wallet').set(auth(driver.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ balance: 0, minBalance: 20000, minTopup: 20000, maxTopup: 5000000, transactions: [] });
  });

  it('nạp dưới mức tối thiểu khi ví âm -> 400 kèm khoảng', async () => {
    const driver = await registerUser();
    await setBalance(driver.user.id, -30000);
    const res = await topup(driver.accessToken, 40000);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({ minTopup: 50000, maxTopup: 5000000 });
  });

  it('ví gần trần -> 400', async () => {
    const driver = await registerUser();
    await setBalance(driver.user.id, 9990000);
    const res = await topup(driver.accessToken, 20000);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('Số dư đã gần mức tối đa 10.000.000đ');
  });

  it('tạo giao dịch nạp -> link VNPay; tạo lần 2 -> PAYMENT_IN_PROGRESS', async () => {
    const driver = await registerUser();
    const first = await topup(driver.accessToken, 50000);
    expect(first.status).toBe(201);
    expect(first.body.data).toEqual({ paymentId: expect.any(Number), paymentUrl: expect.stringContaining('vnp_TxnRef=') });
    const payment = await paymentById(first.body.data.paymentId);
    expect(payment).toMatchObject({ purpose: 'wallet_topup', user_id: driver.user.id, status: 'pending' });

    const second = await topup(driver.accessToken, 50000);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PAYMENT_IN_PROGRESS');
    expect(second.body.error.details.paymentId).toBe(first.body.data.paymentId);
  });
});

describe('IPN nạp ví', () => {
  it('IPN thành công cộng ví, phát wallet:update', async () => {
    const driver = await registerUser();
    const spy = jest.spyOn(notify, 'walletUpdated');
    const payment = await createTopup(driver);
    const res = await simulateIpn(payment.vnpay_txn_ref, { amount: 50000 });

    expect(res.body.RspCode).toBe('00');
    expect(await balanceOf(driver.user.id)).toBe(50000);
    const { rows } = await pool.query('SELECT * FROM wallet_transactions WHERE user_id = $1', [driver.user.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'topup', amount: 50000, payment_id: payment.id });
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userId: driver.user.id, balance: 50000 }));
  });

  it('IPN lặp không cộng 2 lần; IPN sai số tiền -> 04', async () => {
    const driver = await registerUser();
    const payment = await createTopup(driver);
    await simulateIpn(payment.vnpay_txn_ref, { amount: 50000 });

    expect((await simulateIpn(payment.vnpay_txn_ref, { amount: 50000 })).body.RspCode).toBe('02');
    expect(await balanceOf(driver.user.id)).toBe(50000);
    expect((await simulateIpn(payment.vnpay_txn_ref, { amount: 99000 })).body.RspCode).toBe('04');
    expect(await balanceOf(driver.user.id)).toBe(50000);
  });

  it('IPN đến sau khi giao dịch đã failed vì hết hạn -> vẫn cộng ví', async () => {
    const driver = await registerUser();
    const payment = await createTopup(driver);
    await pool.query("UPDATE payments SET status = 'failed' WHERE id = $1", [payment.id]);
    const res = await simulateIpn(payment.vnpay_txn_ref, { amount: 50000 });
    expect(res.body.RspCode).toBe('00');
    expect(await balanceOf(driver.user.id)).toBe(50000);
  });
});

describe('Báo cáo với ví', () => {
  it('reports: walletTopups chỉ admin thấy; phiên cancelled không tính doanh thu', async () => {
    const { portId, owner } = await createStationWithPort();
    const admin = await createAdmin();
    const driver = await registerUser();
    const payment = await createTopup(driver);
    await simulateIpn(payment.vnpay_txn_ref, { amount: 50000 });

    const session = await insertSession({
      portId,
      userId: driver.user.id,
      state: 'cancelled',
      startedAt: new Date(Date.now() - 60 * 1000),
    });
    await pool.query(
      `UPDATE charging_sessions SET ended_at = now(), end_reason = 'no_response', cost = 0, unbilled_energy_kwh = 0.5
       WHERE id = $1`,
      [session.id],
    );

    const asAdmin = await request(app).get('/reports/revenue').set(auth(admin.accessToken));
    expect(asAdmin.body.data).toMatchObject({ walletTopups: 50000, totalSessions: 0, unbilledEnergyKwh: 0.5 });
    const asOwner = await request(app).get('/reports/revenue').set(auth(owner.accessToken));
    expect(asOwner.body.data).toMatchObject({ walletTopups: null, totalSessions: 0, unbilledEnergyKwh: 0.5 });
  });
});
