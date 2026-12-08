// FRONTEND_URL nhận 1 hoặc nhiều origin, cách nhau dấu phẩy, vd khi demo chạy cả domain lẫn localhost:
//   FRONTEND_URL=https://nguyenserovtrongviet.id.vn,http://localhost:5173
// Origin đầu tiên là trang chính: VNPay trả người dùng về đó sau khi thanh toán.
function frontendOrigins() {
  const origins = (process.env.FRONTEND_URL ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return origins.length > 0 ? origins : ['http://localhost:5173'];
}

module.exports = { frontendOrigins };
