/* eslint-disable camelcase */

// Giữ trụ 30 phút thay đặt chỗ + cọc + check-in; giá theo khung giờ; % chia cho đối tác mặt bằng
// (docs/LUONG_NGHIEP_VU.md mục 3, 4). Bảng payments giữ nguyên vì là lịch sử tiền.

exports.up = (pgm) => {
  // Luồng cọc còn chạy tới lúc migrate và trang hoàn tiền tay cũng bị bỏ, nên cọc của lượt sắp đóng
  // và các khoản đang chờ hoàn phải vào ví ngay ở đây. Cọc đã trừ vào phiên sạc thì không trả lại.
  pgm.sql(`
    WITH items AS (
      SELECT p.id AS payment_id, COALESCE(p.user_id, b.user_id) AS user_id, ROUND(p.amount)::int AS amount,
             CASE WHEN p.refund_status = 'due' THEN 'Khoản cần hoàn chuyển vào ví'
                  ELSE 'Cọc đặt chỗ chuyển vào ví' END AS note
      FROM payments p
      LEFT JOIN bookings b ON b.id = p.booking_id
      WHERE COALESCE(p.user_id, b.user_id) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM wallet_transactions w WHERE w.payment_id = p.id)
        AND (p.refund_status = 'due'
             OR (p.purpose = 'booking_deposit' AND p.status = 'success' AND p.refund_status IS NULL
                 AND b.status IN ('pending', 'confirmed', 'checked_in')
                 AND NOT EXISTS (SELECT 1 FROM charging_sessions cs WHERE cs.booking_id = b.id AND cs.deposit_applied > 0)))
    ), added AS (
      INSERT INTO wallet_transactions (user_id, type, amount, balance_after, payment_id, note)
      SELECT i.user_id, 'adjustment', i.amount,
             u.wallet_balance + SUM(i.amount) OVER (PARTITION BY i.user_id ORDER BY i.payment_id),
             i.payment_id, i.note
      FROM items i JOIN users u ON u.id = i.user_id
      WHERE i.amount > 0
      ORDER BY i.user_id, i.payment_id
      RETURNING user_id, amount, payment_id
    ), marked AS (
      UPDATE payments p SET refund_status = 'refunded', refunded_at = now(), refund_note = 'Chuyển vào ví khi bỏ luồng cọc'
      FROM added a WHERE p.id = a.payment_id
    )
    UPDATE users u SET wallet_balance = u.wallet_balance + t.total
    FROM (SELECT user_id, SUM(amount)::int AS total FROM added GROUP BY user_id) t
    WHERE u.id = t.user_id;
  `);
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

  // price_per_kwh thành giá khung bình thường
  pgm.sql(`
    ALTER TABLE price_tiers
      ADD COLUMN off_peak_price INTEGER CHECK (off_peak_price > 0),
      ADD COLUMN peak_price INTEGER CHECK (peak_price > 0);
    UPDATE price_tiers SET off_peak_price = GREATEST(price_per_kwh - 1000, 1), peak_price = price_per_kwh + 2000;
    ALTER TABLE price_tiers ALTER COLUMN off_peak_price SET NOT NULL, ALTER COLUMN peak_price SET NOT NULL;
  `);

  pgm.sql(`
    ALTER TABLE stations ADD COLUMN partner_share_percent INTEGER NOT NULL DEFAULT 18
      CHECK (partner_share_percent BETWEEN 0 AND 50);
  `);
  pgm.sql(`
    ALTER TABLE charging_sessions
      ADD COLUMN off_peak_price INTEGER,
      ADD COLUMN normal_price INTEGER,
      ADD COLUMN peak_price INTEGER,
      ADD COLUMN off_peak_kwh NUMERIC(10,3) NOT NULL DEFAULT 0,
      ADD COLUMN normal_kwh NUMERIC(10,3) NOT NULL DEFAULT 0,
      ADD COLUMN peak_kwh NUMERIC(10,3) NOT NULL DEFAULT 0,
      ADD COLUMN partner_id INTEGER REFERENCES users(id),
      ADD COLUMN partner_share_percent INTEGER NOT NULL DEFAULT 0
        CHECK (partner_share_percent BETWEEN 0 AND 50);
    CREATE INDEX charging_sessions_partner_idx ON charging_sessions (partner_id);
  `);
  // Phiên cũ chỉ có 1 giá nên dồn hết kWh vào khung bình thường; % chia để 0 vì lúc đó chưa có thoả thuận
  pgm.sql(`
    UPDATE charging_sessions cs
    SET off_peak_price = ROUND(cs.unit_price), normal_price = ROUND(cs.unit_price), peak_price = ROUND(cs.unit_price),
        normal_kwh = GREATEST(COALESCE(cs.energy_kwh, 0) - cs.energy_start_kwh, 0),
        partner_id = s.owner_id
    FROM ports p JOIN stations s ON s.id = p.station_id
    WHERE p.id = cs.port_id;
  `);
};

exports.down = (pgm) => {
  // chỉ để dev; dữ liệu 7 cột đã xoá không khôi phục được, cần thì lấy lại từ dump
  pgm.sql(`
    ALTER TABLE charging_sessions
      DROP COLUMN off_peak_price, DROP COLUMN normal_price, DROP COLUMN peak_price,
      DROP COLUMN off_peak_kwh, DROP COLUMN normal_kwh, DROP COLUMN peak_kwh,
      DROP COLUMN partner_id, DROP COLUMN partner_share_percent;
  `);
  pgm.sql('ALTER TABLE stations DROP COLUMN partner_share_percent;');
  pgm.sql('ALTER TABLE price_tiers DROP COLUMN off_peak_price, DROP COLUMN peak_price;');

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
