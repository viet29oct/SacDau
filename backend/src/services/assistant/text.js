// Bỏ dấu, viết thường, chỉ giữ chữ và số: "Trạm Cầu Giấy" -> "tram cau giay"
const normalize = (text) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

module.exports = { normalize };
