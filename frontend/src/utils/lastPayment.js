// Ghi nhớ khoản tiền vừa mở VNPay (nạp ví, hoặc tiền phiên của luồng cũ), để trang /payment-result biết phải hỏi payment nào.
// Backend chỉ trả txnRef khi quay về; khoản cọc thì tra qua /bookings/me, còn nạp ví và tiền phiên
// không có đường tra ngược nên lưu paymentId ở đây ngay trước khi chuyển sang VNPay.
const KEY = 'sacdau:lastPayment';

export function rememberPayment(info) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...info, at: Date.now() }));
  } catch {
    // Trình duyệt chặn storage: trang kết quả vẫn tra được khoản cọc, chỉ thiếu tiền phiên
  }
}

export function recallPayment() {
  try {
    return JSON.parse(sessionStorage.getItem(KEY)) ?? null;
  } catch {
    return null;
  }
}
