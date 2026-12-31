const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const {
  createAdmin,
  createStationWithPort,
  insertBooking,
  insertSession,
  registerUser,
  resetDb,
  simulateIpn,
  withValidSignature,
} = require('./helpers');

beforeEach(resetDb);
afterAll(() => pool.end());

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const topup = (token, amount) => request(app).post('/wallet/topup').set(auth(token)).send({ amount });
const paymentById = async (id) => (await pool.query('SELECT * FROM payments WHERE id = $1', [id])).rows[0];

// Tài xế tạo giao dịch nạp qua API, trả dòng payment để giả lập IPN
const createTopup = async (driver, amount = 30000) => {
  const res = await topup(driver.accessToken, amount);
  expect(res.status).toBe(201);
  return paymentById(res.body.data.paymentId);
};

describe('GET /payments/:id (chống IDOR)', () => {
  it('chính chủ xem được, người khác -> 403, admin xem được; /checkout của người khác -> 403', async () => {
    const driver = await registerUser();
    const other = await registerUser({ email: 'b@example.com' });
    const admin = await createAdmin();
    const { id: paymentId } = await createTopup(driver);

    const get = (token, path = '') => request(app).get(`/payments/${paymentId}${path}`).set('Authorization', `Bearer ${token}`);
    expect((await get(driver.accessToken)).status).toBe(200);
    expect((await get(other.accessToken)).status).toBe(403);
    expect((await get(admin.accessToken)).status).toBe(200);
    expect((await get(other.accessToken, '/checkout')).status).toBe(403);
  });

  it('id không tồn tại -> 404 PAYMENT_NOT_FOUND', async () => {
    const driver = await registerUser();
    const res = await request(app).get('/payments/9999').set('Authorization', `Bearer ${driver.accessToken}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('PAYMENT_NOT_FOUND');
  });

  it('/checkout trả lại đúng link cũ khi còn pending', async () => {
    const driver = await registerUser();
    const payment = await createTopup(driver);
    const res = await request(app).get(`/payments/${payment.id}/checkout`).set(auth(driver.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.data.paymentUrl).toMatch(/^https:/);
    expect(res.body.data.paymentUrl).toBe(payment.checkout_url);
  });

  it('/checkout của giao dịch đã xong -> 400 VALIDATION_ERROR', async () => {
    const driver = await registerUser();
    const payment = await createTopup(driver);
    expect((await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 })).body.RspCode).toBe('00');
    const res = await request(app).get(`/payments/${payment.id}/checkout`).set(auth(driver.accessToken));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Giao dịch đã xử lý xong' });
  });

  it('object Payment không còn field của luồng cọc', async () => {
    const driver = await registerUser();
    const payment = await createTopup(driver);
    const res = await request(app).get(`/payments/${payment.id}`).set(auth(driver.accessToken));
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['id', 'purpose', 'amount', 'status', 'vnpayTxnRef', 'vnpayTransactionNo', 'paidAt', 'createdAt'].sort(),
    );
  });
});

describe('GET /payments/vnpay-return (không update DB, chỉ hiển thị kết quả)', () => {
  it('chữ ký sai -> redirect kèm reason=invalid_signature, không update payments', async () => {
    const driver = await registerUser();
    const payment = await createTopup(driver);

    const res = await request(app)
      .get('/payments/vnpay-return')
      .query({ vnp_TxnRef: payment.vnpay_txn_ref, vnp_ResponseCode: '00', vnp_SecureHash: 'sai-chu-ky' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/reason=invalid_signature/);
    expect((await paymentById(payment.id)).status).toBe('pending');
  });

  it('chữ ký đúng, responseCode 00 -> redirect status=success (vẫn không update DB)', async () => {
    const signed = withValidSignature({ vnp_TxnRef: 'TXN4', vnp_ResponseCode: '00' });
    const res = await request(app).get('/payments/vnpay-return').query(signed);
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/status=success/);
  });
});

describe('GET /payments/vnpay-ipn (VNPay gọi bằng GET, phải trả đúng format VNPay)', () => {
  const setupPending = async () => createTopup(await registerUser());

  it('chữ ký sai -> 97; giao dịch không tồn tại -> 01', async () => {
    const bad = await request(app)
      .get('/payments/vnpay-ipn')
      .query({ vnp_TxnRef: 'TXN5', vnp_ResponseCode: '00', vnp_SecureHash: 'sai' });
    expect(bad.body.RspCode).toBe('97');
    const missing = await simulateIpn('KHONG-TON-TAI', { amount: 1000 });
    expect(missing.body.RspCode).toBe('01');
  });

  it('sai số tiền (giả mạo vnp_Amount) -> 04, giao dịch vẫn pending', async () => {
    const payment = await setupPending();
    const res = await simulateIpn(payment.vnpay_txn_ref, { amount: 1000 });
    expect(res.body.RspCode).toBe('04');
    expect((await paymentById(payment.id)).status).toBe('pending');
  });

  it('00 -> success + lưu mã giao dịch; IPN gọi lại -> 02', async () => {
    const payment = await setupPending();
    const res = await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 });
    expect(res.body).toEqual({ RspCode: '00', Message: 'Confirm Success' });
    expect(await paymentById(payment.id)).toMatchObject({
      status: 'success',
      vnpay_transaction_no: '14231456',
      refund_status: null,
    });

    const again = await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 });
    expect(again.body.RspCode).toBe('02');
  });

  it('server lỗi giữa chừng -> 99 đúng format VNPay, chưa cộng ví; VNPay gọi lại thì cộng', async () => {
    const payment = await setupPending();
    const connect = jest.spyOn(pool, 'connect').mockRejectedValueOnce(new Error('DB mất kết nối'));
    const res = await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 });
    connect.mockRestore();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ RspCode: '99', Message: 'Unknown error' });
    expect((await paymentById(payment.id)).status).toBe('pending');

    expect((await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 })).body.RspCode).toBe('00');
    expect((await paymentById(payment.id)).status).toBe('success');
  });

  it('responseCode khác 00 -> failed, vẫn trả 00 cho VNPay', async () => {
    const payment = await setupPending();
    const res = await simulateIpn(payment.vnpay_txn_ref, { amount: 30000, responseCode: '24' });
    expect(res.body.RspCode).toBe('00');
    expect((await paymentById(payment.id)).status).toBe('failed');
  });

  it('VNPay báo muộn cho giao dịch cọc cũ -> cộng vào ví, chỉ 1 lần', async () => {
    const { portId } = await createStationWithPort();
    const driver = await registerUser();
    const booking = await insertBooking({ userId: driver.user.id, portId, status: 'cancelled' });
    const { rows } = await pool.query(
      `INSERT INTO payments (purpose, booking_id, user_id, amount, status, vnpay_txn_ref)
       VALUES ('booking_deposit', $1, $2, 20000, 'failed', 'TXNCOC') RETURNING id`,
      [booking.id, driver.user.id],
    );

    expect((await simulateIpn('TXNCOC', { amount: 20000 })).body.RspCode).toBe('00');
    expect((await simulateIpn('TXNCOC', { amount: 20000 })).body.RspCode).toBe('02');
    expect((await paymentById(rows[0].id)).status).toBe('success');
    const user = await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [driver.user.id]);
    expect(user.rows[0].wallet_balance).toBe(20000);
    const ledger = await pool.query('SELECT type, amount, payment_id FROM wallet_transactions');
    expect(ledger.rows).toEqual([{ type: 'topup', amount: 20000, payment_id: rows[0].id }]);
  });

  it('giao dịch cọc / trả phiên cũ bị trả trùng -> khoản sau vẫn vào ví, đánh dấu đã hoàn', async () => {
    const { portId } = await createStationWithPort();
    const driver = await registerUser();
    const userId = driver.user.id;
    const booking = await insertBooking({ userId, portId, status: 'cancelled' });
    const session = await insertSession({ portId, userId });
    const insertOld = (purpose, target, id, status, txnRef) =>
      pool.query(
        `INSERT INTO payments (purpose, ${target}, user_id, amount, status, vnpay_txn_ref)
         VALUES ($1, $2, $3, 20000, $4, $5)`,
        [purpose, id, userId, status, txnRef],
      );
    await insertOld('booking_deposit', 'booking_id', booking.id, 'success', 'COC1');
    await insertOld('booking_deposit', 'booking_id', booking.id, 'failed', 'COC2');
    await insertOld('session', 'charging_session_id', session.id, 'success', 'PHIEN1');
    await insertOld('session', 'charging_session_id', session.id, 'failed', 'PHIEN2');

    for (const txnRef of ['COC2', 'PHIEN2']) {
      expect((await simulateIpn(txnRef, { amount: 20000 })).body.RspCode).toBe('00');
    }
    const user = await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [userId]);
    expect(user.rows[0].wallet_balance).toBe(40000);
    const { rows } = await pool.query('SELECT vnpay_txn_ref, status, refund_status FROM payments ORDER BY id');
    expect(rows.map((r) => [r.vnpay_txn_ref, r.status, r.refund_status])).toEqual([
      ['COC1', 'success', null],
      ['COC2', 'success', 'refunded'],
      ['PHIEN1', 'success', null],
      ['PHIEN2', 'success', 'refunded'],
    ]);
  });

  it('giao dịch không có chủ -> success, không lỗi, không ghi sổ ví', async () => {
    const { portId } = await createStationWithPort();
    const session = await insertSession({ portId, userId: null });
    const { rows } = await pool.query(
      `INSERT INTO payments (purpose, charging_session_id, user_id, amount, status, vnpay_txn_ref)
       VALUES ('session', $1, NULL, 30000, 'pending', 'TXNKHONGCHU') RETURNING id`,
      [session.id],
    );

    expect((await simulateIpn('TXNKHONGCHU', { amount: 30000 })).body.RspCode).toBe('00');
    expect(await paymentById(rows[0].id)).toMatchObject({ status: 'success', refund_status: 'due' });
    expect((await pool.query('SELECT 1 FROM wallet_transactions')).rows).toHaveLength(0);
  });
});

describe('Luồng thanh toán cũ', () => {
  it('các route cũ đã bỏ', async () => {
    const admin = await createAdmin();
    const headers = auth(admin.accessToken);
    expect((await request(app).post('/payments').set(headers).send({ chargingSessionId: 1 })).status).toBe(404);
    expect((await request(app).get('/payments/refunds').set(headers)).status).toBe(404);
    expect((await request(app).post('/payments/1/mark-refunded').set(headers)).status).toBe(404);
  });
});
