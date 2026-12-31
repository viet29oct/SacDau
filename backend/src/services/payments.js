const crypto = require('crypto');
const pool = require('../db');
const { logger } = require('../logger');
const vnpay = require('./vnpay');
const { logAudit } = require('./audit');
const { sendSecurityAlertOnce } = require('./securityAlert');
const walletService = require('./wallet');
const notify = require('./notify');

// Object Payment chuẩn theo docs/contracts.md mục 3
const toPayment = (row) => ({
  id: row.id,
  purpose: row.purpose,
  amount: Number(row.amount),
  status: row.status,
  vnpayTxnRef: row.vnpay_txn_ref,
  vnpayTransactionNo: row.vnpay_transaction_no,
  paidAt: row.paid_at,
  createdAt: row.created_at,
});

const newTxnRef = () => `SACDAU${Date.now()}${crypto.randomInt(100, 999)}`;

// Tạo giao dịch VNPay trong transaction của người gọi. Lưu sẵn link đã ký để lấy lại đúng link cũ
// khi tài xế lỡ đóng tab, và lưu vnp_CreateDate (querydr bắt buộc trường này).
const createVnpayPayment = async (client, { purpose, userId, amount, expiresAt, ipAddr, orderInfo }) => {
  const txnRef = newTxnRef();
  const createDate = vnpay.toVnpDate(new Date());
  const expireDate = vnpay.toVnpDate(expiresAt);
  const paymentUrl = vnpay.buildPaymentUrl({ txnRef, amount, orderInfo, ipAddr, createDate, expireDate });
  const { rows } = await client.query(
    `INSERT INTO payments (purpose, user_id, amount, status, vnpay_txn_ref,
                           vnp_create_date, vnp_expire_date, expires_at, checkout_url)
     VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7, $8)
     RETURNING *`,
    [purpose, userId, amount, txnRef, createDate, expireDate, expiresAt, paymentUrl],
  );
  return { payment: rows[0], paymentUrl };
};

// Ghi nhận giao dịch VNPay đã trả thành công (IPN). Tiền đã trừ ở ngân hàng nên luôn vào ví: kể cả giao dịch
// cọc / trả phiên tạo từ trước khi có ví mà VNPay báo muộn. Không kiểm trần số dư vì cùng lý do.
const applySuccessfulPayment = async (client, payment, transactionNo) => {
  // Giao dịch cũ đánh dấu như migration two-way-wallet: đã vào ví là 'refunded', chưa có ví để cộng là 'due'.
  // Để trống thì khoản trả trùng vướng index payments_one_success_per_*, IPN lỗi 500 và tiền không vào ví.
  const legacyStatus = payment.user_id ? 'refunded' : 'due';
  await client.query(
    `UPDATE payments
     SET status = 'success', paid_at = now(), vnpay_transaction_no = $1, refund_status = $3::text,
         refunded_at = CASE WHEN $3::text = 'refunded' THEN now() END,
         refund_note = CASE WHEN $3::text = 'refunded' THEN 'Chuyển vào ví SacDau (VNPay báo muộn)' END
     WHERE id = $2`,
    [transactionNo ?? null, payment.id, payment.purpose === 'wallet_topup' ? null : legacyStatus],
  );
  if (!payment.user_id) {
    logger.warn({ paymentId: payment.id }, 'VNPay báo đã trả nhưng giao dịch không có chủ, chưa cộng được ví');
    return { wallet: null };
  }
  const wallet = await walletService.applyTransaction(client, {
    userId: payment.user_id,
    type: 'topup',
    amount: Math.round(Number(payment.amount)),
    paymentId: payment.id,
    note: 'Nạp ví qua VNPay',
  });
  return { wallet };
};

const AMOUNT_ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

// Xử lý IPN VNPay (chữ ký đã được route kiểm tra). Trả đúng format VNPay: { RspCode, Message }.
// Job đối soát (topupReconcile.js) cũng đưa kết quả querydr qua đây để chỉ có một chỗ cộng ví.
const processIpn = async (params, { source = 'ipn' } = {}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM payments WHERE vnpay_txn_ref = $1 FOR UPDATE', [
      String(params.vnp_TxnRef ?? ''),
    ]);
    const payment = rows[0];
    if (!payment) {
      await client.query('ROLLBACK');
      return { RspCode: '01', Message: 'Order not found' };
    }
    // Chống sửa số tiền: VNPay gửi số tiền * 100
    if (Number(params.vnp_Amount) !== Math.round(Number(payment.amount) * 100)) {
      await client.query('ROLLBACK');
      await logAudit(null, 'payment.invalid_amount', { txnRef: payment.vnpay_txn_ref, vnpAmount: params.vnp_Amount, source });
      // Giao dịch vẫn pending nên VNPay và job đối soát còn báo lại nhiều lần, mỗi giao dịch nhắn 1 tin là đủ
      sendSecurityAlertOnce(
        `invalid_amount:${payment.vnpay_txn_ref}`,
        AMOUNT_ALERT_COOLDOWN_MS,
        `🚨 CẢNH BÁO BẢO MẬT\n\nGiao dịch: ${payment.vnpay_txn_ref}\nHành vi: số tiền VNPay báo về không khớp\nSố tiền đúng: ${Math.round(Number(payment.amount))}đ\nSố tiền nhận: ${Number(params.vnp_Amount) / 100}đ\n\nĐã từ chối, không cộng ví.`,
      );
      return { RspCode: '04', Message: 'Invalid amount' };
    }
    if (payment.status === 'success') {
      await client.query('ROLLBACK');
      return { RspCode: '02', Message: 'Order already confirmed' };
    }

    const paid = params.vnp_ResponseCode === '00' && (params.vnp_TransactionStatus ?? '00') === '00';
    if (!paid) {
      if (payment.status === 'failed') {
        await client.query('ROLLBACK');
        return { RspCode: '02', Message: 'Order already confirmed' };
      }
      await client.query("UPDATE payments SET status = 'failed' WHERE id = $1", [payment.id]);
      await client.query('COMMIT');
      await logAudit(null, 'payment.failed', { txnRef: payment.vnpay_txn_ref, responseCode: params.vnp_ResponseCode });
      return { RspCode: '00', Message: 'Confirm Success' };
    }

    // Kể cả payment đã bị job đánh 'failed' (quá hạn 15 phút) mà VNPay vẫn báo đã trả -> ghi nhận
    const { wallet } = await applySuccessfulPayment(client, payment, params.vnp_TransactionNo);
    await client.query('COMMIT');
    if (wallet) notify.walletUpdated({ userId: payment.user_id, ...wallet });
    await logAudit(null, 'payment.success', {
      txnRef: payment.vnpay_txn_ref,
      purpose: payment.purpose,
      transactionNo: params.vnp_TransactionNo ?? null,
      source,
    });
    return { RspCode: '00', Message: 'Confirm Success' };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

module.exports = { toPayment, createVnpayPayment, applySuccessfulPayment, processIpn };
