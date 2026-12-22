// Ghi nhớ giao dịch nạp ví vừa mở VNPay, để trang /payment-result biết phải hỏi payment nào.
// Backend chỉ trả txnRef khi quay về và không có đường tra ngược từ txnRef,
// nên lưu paymentId ở đây ngay trước khi chuyển sang VNPay.
const KEY = 'sacdau:lastPayment';

export function rememberPayment(info) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...info, at: Date.now() }));
  } catch {
    // Trình duyệt chặn storage: trang kết quả không tra được giao dịch, số dư vẫn xem được ở trang Ví
  }
}

export function recallPayment() {
  try {
    return JSON.parse(sessionStorage.getItem(KEY)) ?? null;
  } catch {
    return null;
  }
}
