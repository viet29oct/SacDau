/* eslint-disable camelcase */

// Số phiên bản của token đăng nhập (docs/LUONG_NGHIEP_VU.md mục 2). Đổi mật khẩu thì tăng 1, token ký
// với số cũ bị từ chối. Mặc định 0 khớp với token cũ chưa có số này, nên không ai bị đăng xuất khi cập nhật.

exports.up = (pgm) => {
  pgm.addColumn('users', { token_version: { type: 'integer', notNull: true, default: 0 } });
};

exports.down = (pgm) => {
  pgm.dropColumn('users', 'token_version');
};
