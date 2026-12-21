// Giả lập VNPay gọi IPN cho 1 giao dịch đang chờ, để demo trên localhost không cần tunnel.
// Trả tiền thật trên cổng sandbox xong VNPay không gọi được localhost, nên giao dịch cứ nằm "pending"
// rồi hết hạn. Script ký IPN bằng VNPAY_HASH_SECRET y như VNPay rồi gọi vào backend đang chạy,
// nên đi đúng đường xác nhận thật (verify chữ ký, so số tiền), không sửa DB trực tiếp.
// Chỉ chạy khi ALLOW_DEV_SCRIPTS=1: trên máy thật, ai có secret cũng cộng được tiền vào ví.
//
// Dùng: npm run fake-ipn -- <vnpTxnRef> [amount]   (amount tính bằng đồng, mặc định lấy theo giao dịch)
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
  const [txnRef, rawAmount] = process.argv.slice(2);
  if (!txnRef) {
    console.error('Dùng: npm run fake-ipn -- <txnRef> [amount]');
    process.exitCode = 1;
    return;
  }

  const { rows } = await query('SELECT id, purpose, amount, status FROM payments WHERE vnpay_txn_ref = $1', [txnRef]);
  const payment = rows[0];
  // Giao dịch đã xong/failed mà giả IPN thành công thì backend có thể ghi khoản "cần hoàn" không có thật.
  // Không có trong DB thì vẫn gọi để in đúng mã backend trả (01).
  if (payment && payment.status !== 'pending') {
    console.error(`Giao dịch ${txnRef} đang ở trạng thái ${payment.status}, không gửi IPN`);
    process.exitCode = 1;
    return;
  }

  const amount = rawAmount !== undefined ? Number(rawAmount) : Number(payment?.amount ?? 0);
  const params = {
    vnp_TxnRef: txnRef,
    vnp_Amount: String(Math.round(amount * 100)),
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: `DEMO${payment?.id ?? 0}`,
  };
  const url = `${API}/payments/vnpay-ipn?${new URLSearchParams({ ...params, vnp_SecureHash: signVnpay(params) })}`;
  const result = await fetch(url).then((r) => r.json());
  console.log(`${txnRef} ${payment?.purpose ?? '?'} ${amount.toLocaleString('vi-VN')}đ:`, result);
  if (result.RspCode !== '00') process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('fake-ipn lỗi:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
