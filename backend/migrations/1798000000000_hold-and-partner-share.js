/* eslint-disable camelcase */

// Giữ trụ 30 phút thay đặt chỗ + cọc + check-in; mức chia doanh thu cho đối tác mặt bằng
// (docs/LUONG_NGHIEP_VU.md mục 3, 4). Bảng payments giữ nguyên vì là lịch sử tiền.

exports.up = (pgm) => {
  // Lượt đặt của luồng cũ còn mở thì đóng lại, vì trạng thái pending/checked_in không còn nữa
  pgm.sql(`
    UPDATE bookings SET status = 'cancelled', cancel_reason = COALESCE(cancel_reason, 'Luồng đặt chỗ cũ đã bỏ'),
           cancelled_at = COALESCE(cancelled_at, now())
     WHERE status IN ('pending', 'confirmed');
  `);
  pgm.sql("UPDATE bookings SET status = 'completed' WHERE status = 'checked_in';");

  pgm.sql('ALTER TABLE bookings DROP CONSTRAINT bookings_no_overlap_port;');
  pgm.sql('ALTER TABLE bookings DROP CONSTRAINT bookings_no_overlap_user;');
  pgm.sql('ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;');
  pgm.sql(`
    ALTER TABLE bookings
      DROP COLUMN hold_expires_at, DROP COLUMN deposit_amount, DROP COLUMN check_in_code,
      DROP COLUMN checkin_failed_attempts, DROP COLUMN checkin_locked_until,
      DROP COLUMN checked_in_at, DROP COLUMN checked_in_by;
  `);
  pgm.sql("ALTER TABLE bookings ALTER COLUMN status SET DEFAULT 'confirmed';");
  pgm.sql(`
    ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
      CHECK (status IN ('confirmed', 'completed', 'cancelled', 'no_show'));
  `);
  // Chỉ lượt đang giữ mới chiếm chỗ: mỗi cổng 1 người giữ, mỗi người giữ 1 cổng
  pgm.sql(`
    ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap_port
      EXCLUDE USING gist (port_id WITH =, tstzrange(start_time, end_time) WITH &&) WHERE (status = 'confirmed');
  `);
  pgm.sql(`
    ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap_user
      EXCLUDE USING gist (user_id WITH =, tstzrange(start_time, end_time) WITH &&) WHERE (status = 'confirmed');
  `);

  pgm.sql(`
    ALTER TABLE stations ADD COLUMN partner_share_per_kwh INTEGER NOT NULL DEFAULT 750
      CHECK (partner_share_per_kwh BETWEEN 0 AND 3900);
  `);
  // 0 cho phiên cũ: lúc đó chưa có thoả thuận chia
  pgm.sql(`
    ALTER TABLE charging_sessions ADD COLUMN partner_share_per_kwh INTEGER NOT NULL DEFAULT 0
      CHECK (partner_share_per_kwh >= 0);
  `);
};

exports.down = (pgm) => {
  // chỉ để dev; dữ liệu 7 cột đã xoá không khôi phục được, cần thì lấy lại từ dump
  pgm.sql('ALTER TABLE charging_sessions DROP COLUMN partner_share_per_kwh;');
  pgm.sql('ALTER TABLE stations DROP COLUMN partner_share_per_kwh;');

  pgm.sql('ALTER TABLE bookings DROP CONSTRAINT bookings_no_overlap_port;');
  pgm.sql('ALTER TABLE bookings DROP CONSTRAINT bookings_no_overlap_user;');
  pgm.sql('ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;');
  pgm.sql(`
    ALTER TABLE bookings
      ADD COLUMN hold_expires_at TIMESTAMPTZ,
      ADD COLUMN deposit_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
      ADD COLUMN check_in_code TEXT,
      ADD COLUMN checkin_failed_attempts INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN checkin_locked_until TIMESTAMPTZ,
      ADD COLUMN checked_in_at TIMESTAMPTZ,
      ADD COLUMN checked_in_by INTEGER REFERENCES users(id);
  `);
  pgm.sql("ALTER TABLE bookings ALTER COLUMN status SET DEFAULT 'pending';");
  pgm.sql(`
    ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
      CHECK (status IN ('pending', 'confirmed', 'checked_in', 'completed', 'cancelled', 'no_show'));
  `);
  pgm.sql(`
    ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap_port
      EXCLUDE USING gist (port_id WITH =, tstzrange(start_time, end_time) WITH &&)
      WHERE (status IN ('pending', 'confirmed', 'checked_in'));
  `);
  pgm.sql(`
    ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap_user
      EXCLUDE USING gist (user_id WITH =, tstzrange(start_time, end_time) WITH &&)
      WHERE (status IN ('pending', 'confirmed', 'checked_in'));
  `);
};
