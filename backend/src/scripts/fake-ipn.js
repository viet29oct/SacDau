// Giả lập VNPay gọi IPN cho giao dịch đang chờ, để demo trên localhost không cần tunnel.
// Trả tiền thật trên cổng sandbox xong VNPay không gọi được localhost, nên cọc/phiên cứ nằm "pending"
// rồi hết hạn. Script ký IPN bằng VNPAY_HASH_SECRET y như VNPay rồi gọi vào backend đang chạy,
// nên đi đúng đường xác nhận thật (verify chữ ký, so số tiền), không sửa DB trực tiếp.
//
// Dùng: npm run fake-ipn                 (mọi giao dịch pending chưa hết hạn)
//       npm run fake-ipn -- <vnpTxnRef>  (một giao dịch)
require('dotenv/config');
const crypto = require('crypto');
const pool = require('../db');
const { query } = require('../db');

const API = `http://localhost:${process.env.PORT ?? 3000}`;

// Ký giống services/vnpay.js
const signVnpay = (params) => {
  const keys = Object.keys(params).filter((k) => params[k] !== '' && params[k] != null).sort();
  const data = keys.map((k) => `${k}=${encodeURIComponent(String(params[k])).replace(/%20/g, '+')}`).join('&');
  return crypto.createHmac('sha512', process.env.VNPAY_HASH_SECRET).update(data, 'utf-8').digest('hex');
};

async function main() {
  const txnRef = process.argv[2];
  const { rows } = txnRef
    ? await query(`SELECT id, purpose, amount, vnpay_txn_ref FROM payments WHERE vnpay_txn_ref = $1 AND status = 'pending'`, [
        txnRef,
      ])
    : await query(
        `SELECT id, purpose, amount, vnpay_txn_ref FROM payments
         WHERE status = 'pending' AND (expires_at IS NULL OR expires_at > now()) ORDER BY id`,
      );
  if (rows.length === 0) {
    // Giao dịch đã failed/cancelled mà giả IPN thành công thì backend ghi nhận khoản "cần hoàn" không có thật
    console.log(txnRef ? `Không thấy giao dịch ${txnRef} đang chờ thanh toán` : 'Không có giao dịch nào đang chờ.');
    return;
  }

  for (const p of rows) {
    const params = {
      vnp_TxnRef: p.vnpay_txn_ref,
      vnp_Amount: String(Math.round(Number(p.amount) * 100)),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: `DEMO${p.id}`,
    };
    const url = `${API}/payments/vnpay-ipn?${new URLSearchParams({ ...params, vnp_SecureHash: signVnpay(params) })}`;
    const result = await fetch(url).then((r) => r.json());
    const what = p.purpose === 'booking_deposit' ? 'cọc' : 'phiên';
    console.log(`#${p.id} ${what} ${Number(p.amount).toLocaleString('vi-VN')}đ ${p.vnpay_txn_ref}:`, result);
  }
}

main()
  .catch((err) => {
    console.error('fake-ipn lỗi:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
