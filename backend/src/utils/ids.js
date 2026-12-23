// Cột id là integer của Postgres: số lớn hơn mức này làm câu SQL lỗi nên coi như id không tồn tại
const MAX_ID = 2147483647;

// Đọc id trên URL; không hợp lệ thì trả null để route tự báo lỗi 404 của mình
const parseId = (raw) => {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 && id <= MAX_ID ? id : null;
};

module.exports = { MAX_ID, parseId };
