// Chạy trước mỗi file test, trước khi import app/db.
// Test luôn dùng DB riêng sacdau_test (vì mỗi test xoá sạch bảng users), không đụng DB dev.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://sacdau_user:sacdau_dev_pw@localhost:5433/sacdau_test';
process.env.JWT_SECRET = 'test_access_secret';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret';
// Test đăng ký hàng chục tài xế từ cùng IP; giới hạn thật (10/giờ) test riêng ở auth.test.js
process.env.REGISTER_RATE_LIMIT = '1000';
// Máy dev có token thật trong .env thì chạy test cũng không được nhắn vào nhóm
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_CHAT_ID = '';

// VNPay: không gọi mạng thật trong test, chỉ cần đủ biến để buildPaymentUrl/verifySignature không throw
process.env.VNPAY_TMN_CODE = 'TESTTMN';
process.env.VNPAY_HASH_SECRET = 'test_vnpay_hash_secret';
process.env.VNPAY_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
process.env.VNPAY_RETURN_URL = 'http://localhost:3000/payments/vnpay-return';

if (!/_test$/.test(new URL(process.env.DATABASE_URL).pathname)) {
  throw new Error('DATABASE_URL của test phải trỏ tới DB có tên kết thúc bằng _test');
}
