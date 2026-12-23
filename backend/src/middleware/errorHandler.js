const { AppError, fail } = require('../utils/http');

const notFoundHandler = (_req, res) => {
  fail(res, 404, 'NOT_FOUND', 'Không tìm thấy endpoint');
};

const errorHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    fail(res, err.status, err.code, err.message, err.details);
    return;
  }
  // Body JSON sai cú pháp (express.json() ném lỗi này)
  if (err?.type === 'entity.parse.failed') {
    fail(res, 400, 'VALIDATION_ERROR', 'Body không phải JSON hợp lệ');
    return;
  }
  // Body vượt giới hạn của express.json() (mặc định 100 KB). contracts.md chưa có mã riêng cho 413
  // và không được tự đặt mã mới, nên giữ VALIDATION_ERROR, chỉ đổi status.
  if (err?.type === 'entity.too.large') {
    fail(res, 413, 'VALIDATION_ERROR', 'Dữ liệu gửi lên quá lớn');
    return;
  }
  // Lỗi do request của body-parser/router: charset, Content-Encoding lạ, gzip hỏng, % hỏng trên URL
  const status = err?.status ?? err?.statusCode;
  if (status >= 400 && status < 500) {
    fail(res, 400, 'VALIDATION_ERROR', 'Yêu cầu không hợp lệ');
    return;
  }
  console.error(err);
  // Không trả err.message ra ngoài để tránh lộ chi tiết nội bộ (câu SQL, stack...)
  fail(res, 500, 'INTERNAL_ERROR', 'Lỗi máy chủ');
};

module.exports = { notFoundHandler, errorHandler };
