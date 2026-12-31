const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { reconcileTopups } = require('../src/services/topupReconcile');
const { registerUser, resetDb, simulateIpn } = require('./helpers');

const MINUTE = 60 * 1000;
const RESPONSE_FIELDS = [
  'ResponseId', 'Command', 'ResponseCode', 'Message', 'TmnCode', 'TxnRef', 'Amount', 'BankCode', 'PayDate',
  'TransactionNo', 'TransactionType', 'TransactionStatus', 'OrderInfo', 'PromotionCode', 'PromotionAmount',
];
const hmac = (data) => crypto.createHmac('sha512', process.env.VNPAY_HASH_SECRET).update(data, 'utf-8').digest('hex');

let driver;
let payment;
let fetchMock;

// Câu trả lời querydr đã ký; over ghi đè từng field để giả lập các tình huống
const answer = (over = {}) => {
  const body = {
    vnp_ResponseId: 'r1',
    vnp_Command: 'querydr',
    vnp_ResponseCode: '00',
    vnp_Message: 'QueryDR Success',
    vnp_TmnCode: 'TESTTMN',
    vnp_TxnRef: payment.vnpay_txn_ref,
    vnp_Amount: '3000000',
    vnp_BankCode: 'NCB',
    vnp_TransactionNo: '14231456',
    vnp_TransactionType: '01',
    vnp_TransactionStatus: '00',
    vnp_OrderInfo: 'Nap vi SacDau',
    ...over,
  };
  return { ...body, vnp_SecureHash: hmac(RESPONSE_FIELDS.map((f) => body[`vnp_${f}`] ?? '').join('|')) };
};
const reply = (body) => fetchMock.mockImplementation(async () => ({ json: async () => body }));
// Chạy job ở thời điểm quá hạn `minutes` phút
const runAt = (minutes) => reconcileTopups({ now: new Date(payment.expires_at.getTime() + minutes * MINUTE) });
const status = async () => (await pool.query('SELECT status FROM payments WHERE id = $1', [payment.id])).rows[0].status;
const balance = async () =>
  (await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [driver.user.id])).rows[0].wallet_balance;

beforeEach(async () => {
  await resetDb();
  driver = await registerUser();
  const res = await request(app)
    .post('/wallet/topup')
    .set('Authorization', `Bearer ${driver.accessToken}`)
    .send({ amount: 30000 });
  payment = (await pool.query('SELECT * FROM payments WHERE id = $1', [res.body.data.paymentId])).rows[0];
  // resetDb có thể trả id về 1; chạy 1 lượt không có giao dịch quá hạn để job quên lần hỏi của test trước
  await reconcileTopups({ now: new Date(0) });
  fetchMock = jest.spyOn(global, 'fetch');
});
afterEach(() => fetchMock.mockRestore());
afterAll(() => pool.end());

describe('Đối soát nạp ví bằng querydr', () => {
  it('chưa quá hạn 1 phút -> không hỏi VNPay', async () => {
    reply(answer());
    await runAt(0.5);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await status()).toBe('pending');
  });

  it('đã trả -> cộng ví 1 lần, IPN tới sau trả 02; request ký đúng thứ tự field', async () => {
    reply(answer());
    await runAt(2);
    expect(await status()).toBe('success');
    expect(await balance()).toBe(30000);

    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent).toMatchObject({ vnp_Command: 'querydr', vnp_TransactionDate: payment.vnp_create_date });
    expect(sent.vnp_SecureHash).toBe(
      hmac(
        [
          sent.vnp_RequestId, '2.1.0', 'querydr', 'TESTTMN', payment.vnpay_txn_ref,
          payment.vnp_create_date, sent.vnp_CreateDate, sent.vnp_IpAddr, sent.vnp_OrderInfo,
        ].join('|'),
      ),
    );

    expect((await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 })).body.RspCode).toBe('02');
    await runAt(5);
    expect(await balance()).toBe(30000);
    const audit = await pool.query("SELECT detail FROM audit_logs WHERE action = 'payment.success'");
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].detail.source).toBe('querydr');
  });

  it('IPN báo đã trả trong lúc đang chờ querydr -> chỉ cộng 1 lần', async () => {
    fetchMock.mockImplementation(async () => {
      await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 });
      return { json: async () => answer() };
    });
    await runAt(2);
    expect(await balance()).toBe(30000);
    expect((await pool.query('SELECT 1 FROM wallet_transactions')).rows).toHaveLength(1);
  });

  it('IPN đã cộng ví mà querydr trả lời thất bại -> không ghi đè success', async () => {
    fetchMock.mockImplementation(async () => {
      await simulateIpn(payment.vnpay_txn_ref, { amount: 30000 });
      return { json: async () => answer({ vnp_TransactionStatus: '02' }) };
    });
    await runAt(2);
    expect(await status()).toBe('success');
  });

  it('VNPay báo thất bại -> failed, không cộng ví', async () => {
    reply(answer({ vnp_TransactionStatus: '02' }));
    await runAt(2);
    expect(await status()).toBe('failed');
    expect(await balance()).toBe(0);
  });

  it.each([
    ['chưa trả xong', { vnp_TransactionStatus: '01' }],
    ['không tìm thấy giao dịch', { vnp_ResponseCode: '91', vnp_TransactionStatus: undefined }],
  ])('%s -> hỏi lại, quá hạn 10 phút mới failed', async (_name, over) => {
    reply(answer(over));
    await runAt(2);
    expect(await status()).toBe('pending');
    await runAt(11);
    expect(await status()).toBe('failed');
  });

  it('sai số tiền -> failed, không cộng ví, có audit', async () => {
    reply(answer({ vnp_Amount: '100000' }));
    await runAt(2);
    expect(await status()).toBe('failed');
    expect(await balance()).toBe(0);
    const audit = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'payment.invalid_amount'");
    expect(audit.rows).toHaveLength(1);
  });

  it.each([
    ['sai chữ ký', () => ({ ...answer(), vnp_SecureHash: 'a'.repeat(128) })],
    ['của giao dịch khác', () => answer({ vnp_TxnRef: 'KHAC' })],
    ['sandbox lỗi 99, không có chữ ký', () => ({ vnp_ResponseCode: '99', vnp_Message: 'Unexpected error' })],
    ['giao dịch đã hoàn', () => answer({ vnp_TransactionType: '02' })],
    ['nghi gian lận', () => answer({ vnp_TransactionStatus: '07' })],
  ])('trả lời %s -> không cộng ví, giữ pending', async (_name, body) => {
    reply(body());
    await runAt(2);
    await runAt(30);
    expect(await status()).toBe('pending');
    expect(await balance()).toBe(0);
  });

  it('không gọi được VNPay -> hỏi lại thưa dần, 24 giờ mới failed, tài xế vẫn nạp mới được', async () => {
    fetchMock.mockRejectedValue(new Error('timeout'));
    await runAt(2);
    await runAt(2.5); // chưa đủ 1 phút từ lần hỏi trước
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await runAt(20);
    await runAt(25); // sau 10 phút đầu thì cách nhau 10 phút
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await status()).toBe('pending');

    await pool.query("UPDATE payments SET expires_at = now() - interval '20 minutes' WHERE id = $1", [payment.id]);
    const res = await request(app)
      .post('/wallet/topup')
      .set('Authorization', `Bearer ${driver.accessToken}`)
      .send({ amount: 30000 });
    expect(res.status).toBe(201);
    await pool.query('UPDATE payments SET expires_at = $2 WHERE id = $1', [payment.id, payment.expires_at]);

    await runAt(24 * 60 + 1);
    expect(await status()).toBe('failed');
  });
});
