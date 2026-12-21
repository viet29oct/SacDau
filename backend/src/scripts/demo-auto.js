// Phần "hậu trường" của buổi demo luồng 2 chiều: tài xế bấm Nạp ví trên giao diện, VNPay sandbox không gọi
// được localhost -> script gửi IPN đã ký (như fake-ipn) cho giao dịch nạp ví đang chờ mới nhất, ví được cộng.
// Mạch do Wokwi hoặc `npm run fake-station -- --station ST01` đóng vai, script không gửi bản tin MQTT.
// Bỏ phần tự check-in và phiên trái phép của luồng cũ (contract: đã bỏ POST /bookings/:id/check-in).
//
// Dùng: npm run demo:ipn   (cần backend đang chạy, ALLOW_DEV_SCRIPTS=1)
require('dotenv/config');
const crypto = require('crypto');
const pool = require('../db');
const { query } = require('../db');

if (process.env.ALLOW_DEV_SCRIPTS !== '1') {
  console.error('Script dev chỉ chạy khi ALLOW_DEV_SCRIPTS=1 (xem backend/.env.example)');
  process.exit(1);
}

const API = `http://localhost:${process.env.PORT ?? 3000}`;

// Ký giống services/vnpay.js
const signVnpay = (params) => {
  const keys = Object.keys(params).filter((k) => params[k] !== '' && params[k] != null).sort();
  const data = keys.map((k) => `${k}=${encodeURIComponent(String(params[k])).replace(/%20/g, '+')}`).join('&');
  return crypto.createHmac('sha512', process.env.VNPAY_HASH_SECRET).update(data, 'utf-8').digest('hex');
};

async function main() {
  const { rows } = await query(
    `SELECT id, amount, vnpay_txn_ref FROM payments
     WHERE purpose = 'wallet_topup' AND status = 'pending' AND (expires_at IS NULL OR expires_at > now())
     ORDER BY id DESC
     LIMIT 1`,
  );
  const p = rows[0];
  if (!p) {
    console.log('Không có giao dịch nạp ví nào đang chờ.');
    return;
  }
  const params = {
    vnp_TxnRef: p.vnpay_txn_ref,
    vnp_Amount: String(Math.round(Number(p.amount) * 100)),
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: `DEMO${p.id}`,
  };
  const url = `${API}/payments/vnpay-ipn?${new URLSearchParams({ ...params, vnp_SecureHash: signVnpay(params) })}`;
  const result = await fetch(url).then((r) => r.json());
  console.log(`VNPay xác nhận nạp ví ${Number(p.amount).toLocaleString('vi-VN')}đ (${p.vnpay_txn_ref}):`, result);
  if (result.RspCode !== '00') process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('demo:ipn lỗi:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
