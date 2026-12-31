const { Router } = require('express');
const pool = require('../db');
const { withTransaction } = require('../db/transaction');
const { authMiddleware, rbacMiddleware } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { parseBody } = require('../validation/validate');
const { topupSchema } = require('../validation/schemas');
const { logAudit } = require('../services/audit');
const rules = require('../config/rules');
const wallet = require('../services/wallet');
const { createVnpayPayment } = require('../services/payments');

const router = Router();

// Ví trả trước của tài xế (docs/contracts.md mục 4). Tiền chỉ vào ví khi VNPay xác nhận đã trả,
// qua IPN hoặc querydr (services/payments.js, topupReconcile.js); route này chỉ tạo giao dịch nạp.

// GET /wallet — số dư, khoảng được nạp lúc này, 50 giao dịch mới nhất
router.get(
  '/wallet',
  authMiddleware,
  rbacMiddleware('driver'),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [req.user.id]);
    const balance = Number(rows[0].wallet_balance);
    const transactions = await wallet.listTransactions(pool, req.user.id, 50);
    ok(res, { balance, ...wallet.topupLimits(balance), transactions });
  }),
);

// POST /wallet/topup { amount } — tạo giao dịch VNPay nạp ví
router.post(
  '/wallet/topup',
  authMiddleware,
  rbacMiddleware('driver'),
  asyncHandler(async (req, res) => {
    const { amount } = parseBody(topupSchema, req.body);
    const now = new Date();

    const { payment, paymentUrl } = await withTransaction(async (client) => {
      // Khoá user: 2 request nạp song song không tạo được 2 giao dịch pending
      const { balance } = await wallet.lockUser(client, req.user.id);
      const { minTopup, maxTopup } = wallet.topupLimits(balance);
      if (maxTopup < minTopup) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Số dư đã gần mức tối đa 10.000.000đ', { minTopup, maxTopup });
      }
      if (amount < minTopup || amount > maxTopup) {
        throw new AppError(400, 'VALIDATION_ERROR', `Số tiền nạp từ ${minTopup} đến ${maxTopup}đ`, { minTopup, maxTopup });
      }

      const { rows } = await client.query(
        `SELECT id FROM payments
         WHERE user_id = $1 AND purpose = 'wallet_topup' AND status = 'pending' AND expires_at > now()`,
        [req.user.id],
      );
      if (rows[0]) {
        throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'Bạn có giao dịch nạp tiền chưa xong', { paymentId: rows[0].id });
      }

      return createVnpayPayment(client, {
        purpose: 'wallet_topup',
        userId: req.user.id,
        amount,
        expiresAt: new Date(now.getTime() + rules.PAYMENT_EXPIRE_MINUTES * rules.MINUTE_MS),
        ipAddr: req.ip,
        orderInfo: 'Nap vi SacDau',
      });
    });

    await logAudit(req.user.id, 'payment.create', { purpose: 'wallet_topup', txnRef: payment.vnpay_txn_ref, amount });
    ok(res, { paymentId: payment.id, paymentUrl }, 201);
  }),
);

module.exports = router;
