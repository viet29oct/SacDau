const { Client } = require('pg');
const pool = require('../src/db');
const { setupAppRole } = require('../src/db/appRole');

const ROLE = 'sacdau_app_test';
const PASSWORD = "mat'khau";

const dropRole = async () => {
  const { rows } = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ROLE]);
  if (rows[0]) await pool.query(`DROP TABLE IF EXISTS bang_moi; DROP OWNED BY ${ROLE}; DROP ROLE ${ROLE}`);
};

const setup = async (role = ROLE) => {
  const client = await pool.connect();
  try {
    await setupAppRole(client, { role, password: PASSWORD });
  } finally {
    client.release();
  }
};

describe('tài khoản Postgres ít quyền của backend', () => {
  let app;

  beforeAll(async () => {
    await dropRole();
    await setup();
    await setup(); // chạy lại không lỗi
    const url = new URL(process.env.DATABASE_URL);
    app = new Client({
      host: url.hostname,
      port: Number(url.port),
      database: url.pathname.slice(1),
      user: ROLE,
      password: PASSWORD,
    });
    await app.connect();
  });

  afterAll(async () => {
    await app?.end();
    await dropRole();
    await pool.end();
  });

  it('đọc, ghi được mọi bảng của SacDau', async () => {
    const { rows } = await app.query(
      `SELECT relname FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname NOT IN ('pgmigrations', 'spatial_ref_sys')
         AND NOT (has_table_privilege(oid, 'SELECT') AND has_table_privilege(oid, 'INSERT')
              AND has_table_privilege(oid, 'UPDATE') AND has_table_privilege(oid, 'DELETE'))`,
    );
    expect(rows).toEqual([]);
    await app.query("INSERT INTO audit_logs (action) VALUES ('test.app_role')");
    const { rowCount } = await app.query("DELETE FROM audit_logs WHERE action = 'test.app_role'");
    expect(rowCount).toBe(1);
  });

  it('bảng tạo sau bằng migration cũng dùng được', async () => {
    await pool.query('CREATE TABLE bang_moi (id serial PRIMARY KEY)');
    const { rows } = await app.query('INSERT INTO bang_moi DEFAULT VALUES RETURNING id');
    expect(rows[0].id).toBe(1);
  });

  it.each([
    ['chạy lệnh hệ điều hành', "COPY (SELECT 1) TO PROGRAM 'true'"],
    ['đọc file trên máy chủ', "SELECT pg_read_file('/etc/passwd')"],
    ['xoá bảng', 'DROP TABLE users'],
    ['sửa cấu trúc bảng', 'ALTER TABLE users ADD COLUMN x int'],
    ['tạo bảng', 'CREATE TABLE lau (id int)'],
    ['tạo tài khoản', 'CREATE ROLE lau'],
    ['sửa lịch sử migration', 'DELETE FROM pgmigrations'],
  ])('không %s được', async (_ten, sql) => {
    await expect(app.query(sql)).rejects.toMatchObject({ code: '42501' });
  });

  it('không hạ quyền tài khoản quản trị khi gõ nhầm tên', async () => {
    const { rows } = await pool.query('SELECT current_user AS name');
    await expect(setup(rows[0].name)).rejects.toThrow('Superuser');
  });
});
