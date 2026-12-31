const pool = require('../db');
const { logger } = require('../logger');
const rules = require('../config/rules');
const vnpay = require('./vnpay');
const { logAudit } = require('./audit');
const { processIpn } = require('./payments');

// Nạp ví quá hạn mà chưa có IPN: hỏi VNPay (querydr) rồi mới kết luận, để IPN rớt không làm tài xế
// mất tiền. Chưa có câu trả lời rõ thì giữ pending và hỏi lại; tài xế vẫn tạo được giao dịch mới vì
// POST /wallet/topup chỉ chặn giao dịch còn hạn.

const lastAskedAt = new Map(); // paymentId -> ms; mất khi khởi động lại thì chỉ là hỏi lại sớm hơn
let running = false;

// 'paid' | 'failed' | 'unfinished' (chưa trả xong) | 'unclear' (đảo, hoàn, nghi gian lận: cần người xem)
const readResult = (result) => {
  if (result.vnp_ResponseCode === '91') return 'unfinished';
  if (result.vnp_ResponseCode !== '00') return 'unclear';
  if (result.vnp_TransactionStatus === '00' && result.vnp_TransactionType === '01') return 'paid';
  if (result.vnp_TransactionStatus === '01') return 'unfinished';
  if (result.vnp_TransactionStatus === '02') return 'failed';
  return 'unclear';
};

const markFailed = async (payment, reason) => {
  // status = 'pending': IPN vừa cộng ví xong thì không ghi đè
  const { rowCount } = await pool.query("UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'", [
    payment.id,
  ]);
  if (rowCount) await logAudit(null, 'payment.failed', { txnRef: payment.vnpay_txn_ref, source: 'querydr', reason });
};

const reconcileOne = async (payment, now) => {
  const overdueMs = now.getTime() - payment.expires_at.getTime();
  let outcome;
  try {
    const result = await vnpay.queryTransaction({
      txnRef: payment.vnpay_txn_ref,
      transactionDate: payment.vnp_create_date,
      now,
    });
    outcome = readResult(result);
    if (outcome === 'paid') {
      const { RspCode } = await processIpn(result, { source: 'querydr' });
      // Sai số tiền thì hỏi lại cũng vậy; processIpn đã ghi audit
      if (RspCode === '04') await markFailed(payment, 'invalid_amount');
      return;
    }
    if (outcome === 'unclear') {
      logger.warn(
        { txnRef: payment.vnpay_txn_ref, code: result.vnp_ResponseCode, status: result.vnp_TransactionStatus },
        'querydr: kết quả chưa rõ, chưa cộng ví',
      );
    }
  } catch (err) {
    outcome = 'unclear';
    logger.warn({ txnRef: payment.vnpay_txn_ref, err: err.message }, 'querydr: chưa hỏi được VNPay');
  }

  if (outcome === 'failed') await markFailed(payment, 'vnpay_failed');
  else if (outcome === 'unfinished' && overdueMs >= rules.TOPUP_UNFINISHED_MINUTES * rules.MINUTE_MS) {
    await markFailed(payment, 'unpaid');
  } else if (overdueMs >= rules.TOPUP_GIVE_UP_HOURS * 60 * rules.MINUTE_MS) {
    await markFailed(payment, 'no_answer');
  }
};

const reconcileTopups = async ({ now }) => {
  // VNPay chậm thì một lượt có thể dài hơn chu kỳ của scheduler
  if (running) return;
  running = true;
  try {
    const { rows } = await pool.query(
      `SELECT id, vnpay_txn_ref, vnp_create_date, expires_at FROM payments
       WHERE purpose = 'wallet_topup' AND status = 'pending' AND expires_at + interval '1 minute' < $1
       ORDER BY expires_at`,
      [now],
    );
    const pendingIds = new Set(rows.map((row) => row.id));
    for (const id of lastAskedAt.keys()) if (!pendingIds.has(id)) lastAskedAt.delete(id);

    for (const payment of rows) {
      const askedAt = lastAskedAt.get(payment.id);
      // Xét theo lần hỏi trước, để vừa qua mốc TOPUP_UNFINISHED_MINUTES là hỏi ngay chứ không chờ thêm
      const askedEarly = askedAt - payment.expires_at < rules.TOPUP_UNFINISHED_MINUTES * rules.MINUTE_MS;
      const waitMs = (askedEarly ? 1 : rules.TOPUP_RETRY_MINUTES) * rules.MINUTE_MS;
      if (askedAt !== undefined && now.getTime() - askedAt < waitMs) continue;
      lastAskedAt.set(payment.id, now.getTime());
      await reconcileOne(payment, now);
    }
  } finally {
    running = false;
  }
};

module.exports = { reconcileTopups };
