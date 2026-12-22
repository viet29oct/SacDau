/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
exports.shorthands = undefined;

// Luồng sạc 2 chiều (bản 20/12/2026) — đặc tả ở docs/LUONG_NGHIEP_VU.md, docs/contracts.md:
// ví trả trước (số dư + sổ giao dịch chỉ thêm), bậc giá theo công suất cổng, lệnh xuống mạch,
// trạng thái phiên mới. Dữ liệu cũ (khoản cần hoàn, cọc booking sắp tới, phiên chưa trả)
// chuyển vào ví ở khối cuối.

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.up = (pgm) => {
  // --- Cổng: công suất và 2 trạng thái mới của mạch 2 chiều ---
  pgm.sql(`
    ALTER TABLE ports ADD COLUMN max_power_kw NUMERIC(6,2) NOT NULL DEFAULT 22
      CHECK (max_power_kw > 0 AND max_power_kw <= 360);
    ALTER TABLE ports DROP CONSTRAINT ports_status_check;
    ALTER TABLE ports ADD CONSTRAINT ports_status_check
      CHECK (status IN ('idle', 'plugged', 'charging', 'finished', 'fault'));
    UPDATE ports p SET max_power_kw = 60 FROM stations s
      WHERE s.id = p.station_id AND s.code = 'ST01' AND p.port_number = 2;
  `);

  // --- Bậc giá ---
  pgm.sql(`
    CREATE TABLE price_tiers (
      min_power_kw NUMERIC(6,2) PRIMARY KEY CHECK (min_power_kw >= 0 AND min_power_kw <= 360),
      price_per_kwh INTEGER NOT NULL CHECK (price_per_kwh > 0)
    );
    INSERT INTO price_tiers (min_power_kw, price_per_kwh) VALUES (0, 3900), (22, 4200), (60, 4800), (120, 5400);
  `);

  // --- Số dư ví ---
  pgm.sql('ALTER TABLE users ADD COLUMN wallet_balance INTEGER NOT NULL DEFAULT 0;');

  // --- Phiên sạc ---
  pgm.sql(`
    ALTER TABLE charging_sessions DROP CONSTRAINT charging_sessions_end_reason_check;
    ALTER TABLE charging_sessions ADD CONSTRAINT charging_sessions_end_reason_check CHECK (end_reason IN (
      'energy_limit', 'user_stop', 'staff_stop', 'vehicle_full', 'unplugged', 'offline_timeout', 'over_temp',
      'device_fault', 'device_restart', 'lost_signal', 'manual_close', 'no_response', 'start_rejected',
      'plug_timeout', 'device_idle'));
    ALTER TABLE charging_sessions
      ADD COLUMN state TEXT NOT NULL DEFAULT 'closed'
        CHECK (state IN ('starting', 'charging', 'finished', 'closed', 'cancelled')),
      ADD COLUMN amount_limit INTEGER,
      ADD COLUMN max_energy_kwh NUMERIC(10,3),
      ADD COLUMN finished_at TIMESTAMPTZ,
      ADD COLUMN stop_requested_at TIMESTAMPTZ,
      ADD COLUMN unbilled_energy_kwh NUMERIC(10,3) NOT NULL DEFAULT 0,
      ALTER COLUMN energy_kwh TYPE NUMERIC(10,3);
    ALTER TABLE telemetry ALTER COLUMN energy_kwh TYPE NUMERIC(10,3);
    -- Phiên luồng cũ còn mở: mạch mới không biết các phiên này -> đóng lại làm lịch sử, chờ admin xem
    UPDATE charging_sessions SET ended_at = now(), end_reason = 'manual_close', needs_review = true
      WHERE ended_at IS NULL;
    CREATE UNIQUE INDEX charging_sessions_one_open_per_user ON charging_sessions (user_id)
      WHERE ended_at IS NULL AND user_id IS NOT NULL;
  `);

  // --- Thanh toán: thêm nạp ví ---
  pgm.sql(`
    ALTER TABLE payments DROP CONSTRAINT payments_purpose_check;
    ALTER TABLE payments ADD CONSTRAINT payments_purpose_check
      CHECK (purpose IN ('booking_deposit', 'session', 'wallet_topup'));
    ALTER TABLE payments DROP CONSTRAINT payments_target_check;
    ALTER TABLE payments ADD CONSTRAINT payments_target_check CHECK (
      (purpose = 'booking_deposit' AND booking_id IS NOT NULL)
      OR (purpose = 'session' AND charging_session_id IS NOT NULL)
      OR (purpose = 'wallet_topup' AND user_id IS NOT NULL AND booking_id IS NULL AND charging_session_id IS NULL));
  `);

  // --- Sổ ví: chỉ thêm, không sửa/xoá ---
  pgm.sql(`
    CREATE TABLE wallet_transactions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      type TEXT NOT NULL CHECK (type IN ('topup', 'charge', 'idle_fee', 'adjustment')),
      amount INTEGER NOT NULL CHECK (amount <> 0),
      balance_after INTEGER NOT NULL,
      session_id INTEGER REFERENCES charging_sessions(id),
      payment_id INTEGER REFERENCES payments(id),
      note TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (type NOT IN ('charge', 'idle_fee') OR session_id IS NOT NULL),
      CHECK (type <> 'topup' OR payment_id IS NOT NULL)
    );
    CREATE UNIQUE INDEX wallet_tx_one_per_session_type ON wallet_transactions (session_id, type)
      WHERE type IN ('charge', 'idle_fee');
    CREATE UNIQUE INDEX wallet_tx_one_per_payment ON wallet_transactions (payment_id) WHERE payment_id IS NOT NULL;
    CREATE INDEX wallet_tx_user_idx ON wallet_transactions (user_id, id DESC);
  `);

  // --- Lệnh xuống mạch (id = commandId gửi trong bản tin cmd, do Node sinh bằng crypto.randomUUID()) ---
  pgm.sql(`
    CREATE TABLE device_commands (
      id UUID PRIMARY KEY,
      port_id INTEGER NOT NULL REFERENCES ports(id),
      session_id INTEGER REFERENCES charging_sessions(id),
      action TEXT NOT NULL CHECK (action IN ('start', 'stop', 'reserve', 'release')),
      payload JSONB NOT NULL,
      stop_cause TEXT CHECK (stop_cause IN ('user', 'staff', 'vehicle_full', 'energy_limit', 'reconcile')),
      requested_by INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'expired')),
      reject_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      acked_at TIMESTAMPTZ,
      CHECK ((action = 'stop') = (stop_cause IS NOT NULL))
    );
    CREATE INDEX device_commands_pending_idx ON device_commands (expires_at) WHERE status = 'pending';
    CREATE INDEX device_commands_session_idx ON device_commands (session_id);
  `);

  // --- Chuyển dữ liệu cũ (LUONG_NGHIEP_VU.md mục 9): khoản cần hoàn và cọc của booking sắp tới
  //     cộng vào ví; phiên chưa trả trừ vào ví ---
  pgm.sql(`
    WITH items AS (
      SELECT p.user_id, 'adjustment'::text AS type, ROUND(p.amount)::int AS amount, NULL::int AS session_id,
             p.id AS payment_id, 'Khoản cần hoàn chuyển vào ví'::text AS note, 1 AS ord, p.id AS src_id
      FROM payments p
      WHERE p.refund_status = 'due' AND p.user_id IS NOT NULL
      UNION ALL
      SELECT b.user_id, 'adjustment', ROUND(p.amount)::int, NULL, p.id, 'Cọc đặt chỗ chuyển vào ví', 2, p.id
      FROM bookings b
      JOIN payments p ON p.booking_id = b.id AND p.purpose = 'booking_deposit'
                     AND p.status = 'success' AND p.refund_status IS NULL
      WHERE b.status = 'confirmed' AND b.start_time > now()
      UNION ALL
      SELECT cs.user_id, 'charge', -ROUND(cs.cost - cs.deposit_applied)::int, cs.id, NULL,
             'Phiên cũ chưa trả, trừ vào ví', 3, cs.id
      FROM charging_sessions cs
      WHERE cs.ended_at IS NOT NULL AND cs.user_id IS NOT NULL AND cs.cost - cs.deposit_applied > 0
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.charging_session_id = cs.id AND p.purpose = 'session'
                        AND p.status = 'success' AND p.refund_status IS NULL)
    )
    INSERT INTO wallet_transactions (user_id, type, amount, balance_after, session_id, payment_id, note)
    SELECT user_id, type, amount,
           SUM(amount) OVER (PARTITION BY user_id ORDER BY ord, src_id ROWS UNBOUNDED PRECEDING),
           session_id, payment_id, note
    FROM items WHERE amount <> 0
    ORDER BY user_id, ord, src_id;
    UPDATE users u SET wallet_balance = t.total
    FROM (SELECT user_id, SUM(amount)::int AS total FROM wallet_transactions GROUP BY user_id) t
    WHERE u.id = t.user_id;
    UPDATE payments SET refund_status = 'refunded', refunded_at = now(), refund_note = 'Chuyển vào ví SacDau (luồng 20/12/2026)'
    WHERE id IN (SELECT payment_id FROM wallet_transactions WHERE payment_id IS NOT NULL);
    UPDATE bookings SET status = 'cancelled', cancel_reason = 'migration_wallet', cancelled_at = now()
    WHERE status = 'confirmed' AND start_time > now();
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.down = (pgm) => {
  // chỉ để dev; dữ liệu ví mất, khôi phục bằng dump
  pgm.sql('DROP TABLE device_commands;');
  pgm.sql('DROP TABLE wallet_transactions;');
  pgm.sql("DELETE FROM payments WHERE purpose = 'wallet_topup';");
  pgm.sql('ALTER TABLE payments DROP CONSTRAINT payments_target_check;');
  pgm.sql('ALTER TABLE payments DROP CONSTRAINT payments_purpose_check;');
  pgm.sql(
    "ALTER TABLE payments ADD CONSTRAINT payments_purpose_check CHECK (purpose IN ('booking_deposit', 'session'));",
  );
  pgm.sql(`
    ALTER TABLE payments ADD CONSTRAINT payments_target_check CHECK (
      (purpose = 'booking_deposit' AND booking_id IS NOT NULL)
      OR (purpose = 'session' AND charging_session_id IS NOT NULL));
  `);
  pgm.sql('DROP INDEX charging_sessions_one_open_per_user;');
  pgm.sql('ALTER TABLE charging_sessions DROP CONSTRAINT charging_sessions_end_reason_check;');
  pgm.sql(`
    UPDATE charging_sessions SET end_reason = CASE WHEN end_reason IN ('device_fault', 'over_temp') THEN 'device_fault' ELSE 'manual_close' END
      WHERE end_reason NOT IN ('device_idle', 'device_fault', 'manual_close');
  `);
  pgm.sql(`
    ALTER TABLE charging_sessions ADD CONSTRAINT charging_sessions_end_reason_check
      CHECK (end_reason IN ('device_idle', 'device_fault', 'manual_close'));
  `);
  pgm.sql(`
    ALTER TABLE charging_sessions DROP COLUMN state, DROP COLUMN amount_limit, DROP COLUMN max_energy_kwh,
      DROP COLUMN finished_at, DROP COLUMN stop_requested_at, DROP COLUMN unbilled_energy_kwh,
      ALTER COLUMN energy_kwh TYPE NUMERIC(8,2);
  `);
  pgm.sql('ALTER TABLE telemetry ALTER COLUMN energy_kwh TYPE NUMERIC(8,2);');
  pgm.sql('ALTER TABLE users DROP COLUMN wallet_balance;');
  pgm.sql('DROP TABLE price_tiers;');
  pgm.sql("UPDATE ports SET status = 'idle' WHERE status IN ('plugged', 'finished');");
  pgm.sql('ALTER TABLE ports DROP CONSTRAINT ports_status_check;');
  pgm.sql("ALTER TABLE ports ADD CONSTRAINT ports_status_check CHECK (status IN ('idle', 'charging', 'fault'));");
  pgm.sql('ALTER TABLE ports DROP COLUMN max_power_kw;');
};
