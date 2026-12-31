// Case study SQL Injection (môn Web an toàn). CỐ Ý CÓ LỖ HỔNG, không nằm trong API SacDau.
// Chạy trên DB riêng với dữ liệu giả và chỉ nghe 127.0.0.1. Cách chạy: README.md cùng thư mục.
//   node security/sqli-lab/lab.js            tạo DB lab rồi mở server ở cổng 3999
//   node security/sqli-lab/lab.js --drop     xoá DB lab
const path = require('path');
const { createRequire } = require('module');

const backendDir = path.join(__dirname, '..', '..', 'backend');
const backendRequire = createRequire(path.join(backendDir, 'package.json'));
// Tạo và xoá DB nên cần tài khoản quản trị, không dùng tài khoản ít quyền của backend
backendRequire('dotenv').config({ path: path.join(backendDir, '..', '.env'), quiet: true });
const express = backendRequire('express');
const { Pool } = backendRequire('pg');
const bcrypt = backendRequire('bcryptjs');

const LAB_DB = 'sacdau_sqli_lab';
const HOST = '127.0.0.1';
const PORT = 3999;

if (process.env.NODE_ENV === 'production') throw new Error('Không chạy lab SQL Injection ở production');

const devUrl = new URL(process.env.MIGRATE_DATABASE_URL ?? 'postgres://sacdau_user:sacdau_dev_pw@localhost:5433/sacdau');
if (!['localhost', '127.0.0.1', '[::1]'].includes(devUrl.hostname)) {
  throw new Error('Lab chỉ chạy với Postgres trên máy này');
}
const urlOf = (database) => {
  const url = new URL(devUrl);
  url.pathname = `/${database}`;
  return url.href;
};

const recreateDb = async ({ create }) => {
  const admin = new Pool({ connectionString: urlOf('postgres') });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${LAB_DB} WITH (FORCE)`);
    if (create) await admin.query(`CREATE DATABASE ${LAB_DB}`);
  } finally {
    await admin.end();
  }
};

const seed = async (pool) => {
  await pool.query(`
    CREATE TABLE stations (id serial PRIMARY KEY, code text NOT NULL, name text NOT NULL, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE users (id serial PRIMARY KEY, email text NOT NULL, password_hash text NOT NULL, role text NOT NULL);
    INSERT INTO stations (code, name, is_active) VALUES
      ('LAB01', 'Trạm lab Từ Sơn', true), ('LAB02', 'Trạm lab Quế Võ', true), ('LAB03', 'Trạm lab đã đóng', false);
  `);
  for (const [email, role] of [['admin@lab.test', 'admin'], ['taixe@lab.test', 'driver']]) {
    const hash = await bcrypt.hash(`gia-${role}`, 4);
    await pool.query('INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3)', [email, hash, role]);
  }
};

const buildApp = (pool) => {
  const app = express();
  const route = (url, search) =>
    app.get(url, async (req, res) => {
      try {
        const { rows } = await search(String(req.query.name ?? ''));
        res.json({ success: true, data: rows });
      } catch {
        // Giống API thật: không lộ lỗi DB ra ngoài. sqlmap vẫn khai thác được, nên giấu lỗi không phải cách vá
        res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Lỗi hệ thống' } });
      }
    });

  // LỖ HỔNG: ghép thẳng giá trị người dùng gửi vào câu SQL
  route('/vuln/stations', (name) =>
    pool.query(`SELECT id, code, name FROM stations WHERE is_active AND name ILIKE '%${name}%' ORDER BY id`),
  );

  // ĐÃ VÁ: câu SQL cố định, giá trị đi riêng qua $1 nên không bao giờ được hiểu là SQL
  route('/safe/stations', (name) =>
    pool.query("SELECT id, code, name FROM stations WHERE is_active AND name ILIKE '%' || $1 || '%' ORDER BY id", [name]),
  );
  return app;
};

const main = async () => {
  if (process.argv.includes('--drop')) {
    await recreateDb({ create: false });
    console.log(`Đã xoá DB ${LAB_DB}`);
    return;
  }
  await recreateDb({ create: true });
  const pool = new Pool({ connectionString: urlOf(LAB_DB) });
  pool.on('error', () => {}); // DB lab bị xoá trong lúc server còn chạy
  await seed(pool);
  buildApp(pool).listen(PORT, HOST, () => {
    console.log(`Lab SQL Injection: http://${HOST}:${PORT}/vuln/stations?name=lab và /safe/stations?name=lab`);
  });
};

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
