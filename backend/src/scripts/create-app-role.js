// Tạo tài khoản Postgres ít quyền cho backend. Tên và mật khẩu lấy từ DATABASE_URL (backend/.env),
// kết nối bằng MIGRATE_DATABASE_URL (.env ở thư mục gốc). Chạy lại được, vd khi đổi mật khẩu.
//
// Dùng: npm run db:app-role   (sau npm run migrate:up)
const path = require('path');
const dotenv = require('dotenv');
const { Client } = require('pg');
const { setupAppRole } = require('../db/appRole');

dotenv.config({ path: path.join(__dirname, '../../.env') });
dotenv.config({ path: path.join(__dirname, '../../../.env') });

const main = async () => {
  const { DATABASE_URL, MIGRATE_DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('Thiếu DATABASE_URL trong backend/.env');
  if (!MIGRATE_DATABASE_URL) throw new Error('Thiếu MIGRATE_DATABASE_URL trong .env ở thư mục gốc (xem .env.example)');

  const app = new URL(DATABASE_URL);
  const owner = new URL(MIGRATE_DATABASE_URL);
  if (app.host !== owner.host || app.pathname !== owner.pathname) {
    throw new Error('DATABASE_URL và MIGRATE_DATABASE_URL phải trỏ tới cùng một DB');
  }
  const role = decodeURIComponent(app.username);
  const password = decodeURIComponent(app.password);
  if (!role || !password) throw new Error('DATABASE_URL phải có tên tài khoản và mật khẩu');

  const client = new Client({ connectionString: MIGRATE_DATABASE_URL });
  await client.connect();
  try {
    await setupAppRole(client, { role, password });
  } finally {
    await client.end();
  }
  console.log(`Tài khoản "${role}" đã sẵn sàng, khởi động lại backend để dùng`);
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
