const fs = require('fs');
const path = require('path');
const pool = require('../src/db');
const { withTransaction } = require('../src/db/transaction');
const { applyTransaction, topupLimits } = require('../src/services/wallet');
const { createStationWithPort, createUser, resetDb } = require('./helpers');

beforeEach(resetDb);
afterAll(() => pool.end());

const insertTopupPayment = async (userId, amount = 50000) => {
  const { rows } = await pool.query(
    `INSERT INTO payments (purpose, user_id, amount, status, vnpay_txn_ref, paid_at)
     VALUES ('wallet_topup', $1, $2, 'success', $3, now())
     RETURNING id`,
    [userId, amount, `TOPUP${Date.now()}${Math.random()}`],
  );
  return rows[0].id;
};

const insertSession = async ({ portId, userId, ended = true }) => {
  const { rows } = await pool.query(
    `INSERT INTO charging_sessions (port_id, user_id, started_at, ended_at)
     VALUES ($1, $2, now() - interval '1 hour', ${ended ? 'now()' : 'NULL'})
     RETURNING id`,
    [portId, userId],
  );
  return rows[0].id;
};

const countRows = async (userId) => {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM wallet_transactions WHERE user_id = $1', [userId]);
  return rows[0].n;
};

const topup = (userId, paymentId, amount = 50000) =>
  withTransaction((client) => applyTransaction(client, { userId, type: 'topup', amount, paymentId }));

const charge = (userId, sessionId, amount) =>
  withTransaction((client) => applyTransaction(client, { userId, type: 'charge', amount, sessionId }));

test('nạp ví cộng số dư và ghi sổ có balance_after', async () => {
  const { user } = await createUser();
  const paymentId = await insertTopupPayment(user.id);
  const result = await topup(user.id, paymentId);

  expect(result.balance).toBe(50000);
  expect(result.transaction).toMatchObject({ type: 'topup', amount: 50000, balanceAfter: 50000, paymentId });
  const { rows: users } = await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [user.id]);
  expect(users[0].wallet_balance).toBe(50000);
  const { rows: tx } = await pool.query('SELECT balance_after FROM wallet_transactions WHERE user_id = $1', [user.id]);
  expect(tx).toEqual([{ balance_after: 50000 }]);
});

test('trừ tiền điện ra số âm của amount', async () => {
  const { user } = await createUser();
  const { portId } = await createStationWithPort();
  await topup(user.id, await insertTopupPayment(user.id));
  const sessionId = await insertSession({ portId, userId: user.id });

  const result = await charge(user.id, sessionId, -49997);
  expect(result.balance).toBe(3);
  expect(result.transaction.amount).toBe(-49997);
  expect(result.transaction.sessionId).toBe(sessionId);
});

test('trừ trùng phiên hoặc cộng trùng payment không ghi lần 2', async () => {
  const { user } = await createUser();
  const { portId } = await createStationWithPort();
  const paymentId = await insertTopupPayment(user.id);
  const sessionId = await insertSession({ portId, userId: user.id });

  expect(await topup(user.id, paymentId)).not.toBeNull();
  expect(await topup(user.id, paymentId)).toBeNull();
  expect(await charge(user.id, sessionId, -10000)).not.toBeNull();
  expect(await charge(user.id, sessionId, -10000)).toBeNull();

  expect(await countRows(user.id)).toBe(2);
  const { rows } = await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [user.id]);
  expect(rows[0].wallet_balance).toBe(40000);
});

test('amount 0 không ghi sổ', async () => {
  const { user } = await createUser();
  const { portId } = await createStationWithPort();
  const sessionId = await insertSession({ portId, userId: user.id });

  expect(await charge(user.id, sessionId, 0)).toBeNull();
  expect(await countRows(user.id)).toBe(0);
});

test('trừ quá số dư vẫn ghi, số dư âm', async () => {
  const { user } = await createUser();
  const { portId } = await createStationWithPort();
  await topup(user.id, await insertTopupPayment(user.id));
  const sessionId = await insertSession({ portId, userId: user.id });

  const result = await charge(user.id, sessionId, -60000);
  expect(result.balance).toBe(-10000);
});

test('2 lần nạp song song không mất tiền', async () => {
  const { user } = await createUser();
  const p1 = await insertTopupPayment(user.id, 10000);
  const p2 = await insertTopupPayment(user.id, 10000);

  await Promise.all([topup(user.id, p1, 10000), topup(user.id, p2, 10000)]);

  const { rows: users } = await pool.query('SELECT wallet_balance FROM users WHERE id = $1', [user.id]);
  expect(users[0].wallet_balance).toBe(20000);
  const { rows } = await pool.query('SELECT balance_after FROM wallet_transactions WHERE user_id = $1', [user.id]);
  expect(new Set(rows.map((r) => r.balance_after))).toEqual(new Set([10000, 20000]));
});

test('topupLimits theo số dư', () => {
  const cases = [
    [0, 20000, 5000000],
    [-30000, 50000, 5000000],
    [15000, 20000, 5000000],
    [9000000, 20000, 1000000],
    [9990000, 20000, 10000],
  ];
  for (const [balance, minTopup, maxTopup] of cases) {
    expect(topupLimits(balance)).toEqual({ minBalance: 20000, minTopup, maxTopup });
  }
});

test('payments nhận wallet_topup chỉ có user_id', async () => {
  const { user } = await createUser();
  const { portId } = await createStationWithPort();
  await expect(insertTopupPayment(user.id)).resolves.toEqual(expect.any(Number));

  const { rows } = await pool.query(
    `INSERT INTO bookings (user_id, port_id, start_time, end_time, status)
     VALUES ($1, $2, now() + interval '1 day', now() + interval '1 day 1 hour', 'confirmed')
     RETURNING id`,
    [user.id, portId],
  );
  await expect(
    pool.query(
      `INSERT INTO payments (purpose, booking_id, user_id, amount, status, vnpay_txn_ref)
       VALUES ('wallet_topup', $1, $2, 50000, 'pending', 'TOPUPBAD')`,
      [rows[0].id, user.id],
    ),
  ).rejects.toMatchObject({ code: '23514' });
});

test('mỗi tài xế tối đa 1 phiên mở', async () => {
  const { user } = await createUser();
  const { portIds } = await createStationWithPort({ portsCount: 2 });
  await insertSession({ portId: portIds[0], userId: user.id, ended: false });
  await expect(insertSession({ portId: portIds[1], userId: user.id, ended: false })).rejects.toMatchObject({
    code: '23505',
    constraint: 'charging_sessions_one_open_per_user',
  });
});

test('createStationWithPort gán công suất từng cổng', async () => {
  const { portIds } = await createStationWithPort({ powers: [22, 60] });
  expect(portIds).toHaveLength(2);
  const { rows } = await pool.query('SELECT max_power_kw FROM ports WHERE id = ANY($1) ORDER BY port_number', [
    portIds,
  ]);
  expect(rows.map((r) => Number(r.max_power_kw))).toEqual([22, 60]);
});

test('không có code UPDATE/DELETE sổ ví trong src', () => {
  const listJs = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return listJs(full);
      return entry.name.endsWith('.js') ? [full] : [];
    });
  // demo-reset là công cụ dọn dữ liệu demo trên máy dev (có chặn ALLOW_DEV_SCRIPTS), không phải code chạy thật
  const allowed = [path.join(__dirname, '..', 'src', 'scripts', 'demo-reset.js')];
  const offenders = listJs(path.join(__dirname, '..', 'src')).filter((file) => {
    if (allowed.includes(file)) return false;
    const text = fs.readFileSync(file, 'utf8');
    return text.includes('UPDATE wallet_transactions') || text.includes('DELETE FROM wallet_transactions');
  });
  expect(offenders).toEqual([]);
});
