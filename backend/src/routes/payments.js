const { Router } = require('express');
const { query } = require('../db');
const { authMiddleware, assertOwnerOrAdmin } = require('../middleware/auth');
const { AppError, asyncHandler, ok } = require('../utils/http');
const { parseId } = require('../utils/ids');
const { logger } = require('../logger');
const { logAudit } = require('../services/audit');
const { clientIp, sendSecurityAlertOnce } = require('../services/securityAlert');
const { frontendOrigins } = require('../config/frontendOrigins');
const vnpay = require('../services/vnpay');
const { processIpn, toPayment } = require('../services/payments');

const router = Router();

// Thanh toán chỉ qua VNPay và chỉ để nạp ví (docs/LUONG_NGHIEP_VU.md mục 9). Giao dịch tạo ở routes/wallet.js;
// file này là các route VNPay gọi về và tra giao dịch.

const parsePaymentId = (raw) => {
  const id = parseId(raw);
  if (!id) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch');
  return id;
};

const findPayment = async (id) => {
  const { rows } = await query('SELECT * FROM payments WHERE id = $1', [id]);
  const payment = rows[0];
  if (!payment) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch');
  return payment;
};

// jsonb không nhận ký tự \u0000, query lạ vẫn phải ghi được log
const cleanForLog = (value) => {
  if (typeof value === 'string') return value.replaceAll('\u0000', '');
  if (Array.isArray(value)) return value.map(cleanForLog);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [cleanForLog(k), cleanForLog(v)]));
  }
  return value;
};

const SIGNATURE_ALERT_COOLDOWN_MS = 15 * 60 * 1000;

const alertInvalidSignature = (req, route) =>
  sendSecurityAlertOnce(
    `invalid_signature:${route}`,
    SIGNATURE_ALERT_COOLDOWN_MS,
    `🚨 CẢNH BÁO BẢO MẬT\n\nIP: ${clientIp(req)}\nHành vi: gửi kết quả thanh toán VNPay sai chữ ký (${route})\n\nĐã từ chối, không cộng ví. Trong 15 phút tới các lần tương tự chỉ ghi vào audit_logs.`,
  );

// Lưu ý thứ tự route: các path cố định (/vnpay-return, /vnpay-ipn) phải khai báo TRƯỚC
// "/payments/:id", nếu không Express khớp chúng vào :id.

// GET /payments/vnpay-return — KHÔNG theo envelope chuẩn, chỉ hiển thị kết quả cho người dùng,
// KHÔNG update DB ở route này (người dùng có thể tự sửa query string) — xem contracts.md mục 4.
router.get(
  '/payments/vnpay-return',
  asyncHandler(async (req, res) => {
    const [frontendUrl] = frontendOrigins();
    const valid = vnpay.verifySignature(req.query);
    if (!valid) {
      await logAudit(null, 'payment.invalid_signature', { route: 'vnpay-return', query: cleanForLog(req.query) });
      alertInvalidSignature(req, 'vnpay-return');
      res.redirect(`${frontendUrl}/payment-result?status=failed&reason=invalid_signature`);
      return;
    }

    const success = req.query.vnp_ResponseCode === '00';
    const txnRef = String(req.query.vnp_TxnRef ?? '');
    res.redirect(
      `${frontendUrl}/payment-result?status=${success ? 'success' : 'failed'}&txnRef=${encodeURIComponent(txnRef)}`,
    );
  }),
);

// GET /payments/vnpay-ipn — server-to-server, VNPay gọi bằng GET, PHẢI trả đúng format VNPay
// ({ RspCode, Message }), không theo envelope chuẩn. So số tiền rồi cộng ví ở services/payments.js.
router.get(
  '/payments/vnpay-ipn',
  asyncHandler(async (req, res) => {
    const params = req.query;
    try {
      if (!vnpay.verifySignature(params)) {
        await logAudit(null, 'payment.invalid_signature', { route: 'vnpay-ipn', params: cleanForLog(params) });
        alertInvalidSignature(req, 'vnpay-ipn');
        res.json({ RspCode: '97', Message: 'Invalid signature' });
        return;
      }
      res.json(await processIpn(params));
    } catch (err) {
      // VNPay quy định lỗi bất ngờ phải trả 99, không để rơi xuống errorHandler (500 theo envelope chung)
      logger.error({ err, txnRef: cleanForLog(params.vnp_TxnRef) }, 'IPN VNPay lỗi');
      res.json({ RspCode: '99', Message: 'Unknown error' });
    }
  }),
);

// GET /payments/:id — người trả hoặc admin
router.get(
  '/payments/:id',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const payment = await findPayment(parsePaymentId(req.params.id));
    assertOwnerOrAdmin(req.user, payment.user_id);
    ok(res, toPayment(payment));
  }),
);

// GET /payments/:id/checkout — lấy lại ĐÚNG link VNPay cũ (cùng vnp_TxnRef) khi lỡ đóng tab,
// thay vì tạo giao dịch thứ 2 (dễ trả 2 lần)
router.get(
  '/payments/:id/checkout',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const payment = await findPayment(parsePaymentId(req.params.id));
    if (payment.user_id !== req.user.id) throw new AppError(403, 'FORBIDDEN', 'Không có quyền trên giao dịch này');
    if (payment.status !== 'pending') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Giao dịch đã xử lý xong');
    }
    if (!payment.checkout_url || new Date(payment.expires_at) <= new Date()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Giao dịch đã hết hạn, hãy tạo giao dịch mới');
    }
    ok(res, { paymentUrl: payment.checkout_url });
  }),
);

module.exports = router;
