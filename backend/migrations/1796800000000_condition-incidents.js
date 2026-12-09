/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
exports.shorthands = undefined;

// Sự cố theo điều kiện vận hành, backend tự phát hiện từ telemetry (contracts.md mục 1, 3):
// quá nhiệt (cảnh báo trước khi thiết bị tự báo fault), độ ẩm cao, công suất dao động liên tục.
// telemetry lưu thêm độ ẩm từ DHT22; incidents.detail ghi giá trị đo lúc mở sự cố.

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.up = (pgm) => {
  pgm.sql('ALTER TABLE telemetry ADD COLUMN humidity NUMERIC(5,2);');
  pgm.sql('ALTER TABLE incidents ADD COLUMN detail TEXT;');
  pgm.sql('ALTER TABLE incidents DROP CONSTRAINT incidents_type_check;');
  pgm.sql(`
    ALTER TABLE incidents ADD CONSTRAINT incidents_type_check
    CHECK (type IN ('fault', 'offline', 'overheat', 'high_humidity', 'power_unstable'));
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.down = (pgm) => {
  pgm.sql("DELETE FROM incidents WHERE type IN ('overheat', 'high_humidity', 'power_unstable');");
  pgm.sql('ALTER TABLE incidents DROP CONSTRAINT incidents_type_check;');
  pgm.sql("ALTER TABLE incidents ADD CONSTRAINT incidents_type_check CHECK (type IN ('fault', 'offline'));");
  pgm.sql('ALTER TABLE incidents DROP COLUMN detail;');
  pgm.sql('ALTER TABLE telemetry DROP COLUMN humidity;');
};
