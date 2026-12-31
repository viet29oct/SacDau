const { escapeIdentifier, escapeLiteral } = require('pg');

// Tạo hoặc cập nhật tài khoản Postgres ít quyền mà backend dùng để chạy: chỉ đọc/ghi dữ liệu,
// không đổi được cấu trúc bảng, không chạy được COPY ... TO PROGRAM.
// client phải nối bằng tài khoản chạy migration, vì quyền mặc định chỉ áp cho bảng do chính tài khoản đó tạo.
const setupAppRole = async (client, { role, password }) => {
  const name = escapeIdentifier(role);
  await client.query('BEGIN');
  try {
    const { rows } = await client.query('SELECT rolsuper FROM pg_roles WHERE rolname = $1', [role]);
    // Gõ nhầm tên tài khoản quản trị thì dừng, không hạ quyền của nó
    if (rows[0]?.rolsuper) throw new Error(`"${role}" đang là Superuser, hãy chọn tên khác cho tài khoản của backend`);
    await client.query(
      `${rows[0] ? 'ALTER' : 'CREATE'} ROLE ${name} LOGIN PASSWORD ${escapeLiteral(password)}
       NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
    );
    await client.query(`GRANT USAGE ON SCHEMA public TO ${name}`);

    // Bỏ bảng của extension (spatial_ref_sys) và lịch sử migration
    const { rows: tables } = await client.query(
      `SELECT c.relname FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname <> 'pgmigrations'
         AND NOT EXISTS (SELECT 1 FROM pg_depend d
                         WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`,
    );
    if (tables.length === 0) throw new Error('DB chưa có bảng nào, chạy npm run migrate:up trước');
    const names = tables.map((t) => `public.${escapeIdentifier(t.relname)}`).join(', ');
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${names} TO ${name}`);
    await client.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${name}`);

    // Bảng do migration sau này tạo ra cũng dùng được ngay, không phải chạy lại script
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${name}`,
    );
    await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO ${name}`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
};

module.exports = { setupAppRole };
