/* eslint-disable camelcase */

// Giờ của lần gần nhất server nhận được số điện hợp lệ của phiên (docs/LUONG_NGHIEP_VU.md mục 8.7).
// ports.last_seen_at không thay được: bản tin có số điện bị bỏ vẫn làm nó tăng.

exports.up = (pgm) => {
  pgm.addColumn('charging_sessions', { energy_at: { type: 'timestamptz' } });
};

exports.down = (pgm) => {
  pgm.dropColumn('charging_sessions', 'energy_at');
};
