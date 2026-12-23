const { AppError } = require('../utils/http');
const rules = require('../config/rules');

// Object WalletTransaction chuẩn theo docs/contracts.md mục 3
const toWalletTransaction = (row) => ({
  id: row.id,
  type: row.type,
  amount: Number(row.amount),
  balanceAfter: Number(row.balance_after),
  sessionId: row.session_id,
  paymentId: row.payment_id,
  note: row.note,
  createdAt: row.created_at,
});

// Ví đang âm thì lần nạp đầu phải đủ kéo số dư về lại mức tối thiểu; trần nạp tính theo trần số dư.
const topupLimits = (balance) => ({
  minBalance: rules.MIN_BALANCE_VND,
  minTopup: Math.max(rules.TOPUP_MIN_VND, rules.TOPUP_MIN_VND - balance),
  maxTopup: Math.min(rules.TOPUP_MAX_PER_TX_VND, rules.WALLET_MAX_BALANCE_VND - balance),
});

const lockUser = async (client, userId) => {
  const { rows } = await client.query('SELECT id, wallet_balance, is_active FROM users WHERE id = $1 FOR UPDATE', [userId]);
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  return { id: rows[0].id, balance: Number(rows[0].wallet_balance), isActive: rows[0].is_active };
};

// Ghi 1 dòng sổ ví và cập nhật số dư trong transaction của người gọi. Khoá dòng user trước để
// 2 giao dịch song song không cùng đọc 1 số dư cũ. Trả null khi đã có dòng cùng phiên/payment
// (IPN gọi lại, engine chạy lại) -> người gọi cứ gọi lại được mà không trừ/cộng 2 lần.
// Không chặn số dư âm: phiên sạc lố vài đồng vẫn phải trừ đủ, người gọi tự quyết.
const applyTransaction = async (
  client,
  { userId, type, amount, sessionId = null, paymentId = null, note = null, createdBy = null },
) => {
  if (!Number.isInteger(amount)) throw new Error('amount phải là số nguyên VNĐ');
  if (amount === 0) return null;
  if (((type === 'charge' || type === 'idle_fee') && sessionId == null) || (type === 'topup' && paymentId == null)) {
    throw new Error('thiếu sessionId/paymentId');
  }

  const user = await lockUser(client, userId);

  if (type === 'charge' || type === 'idle_fee') {
    const { rows } = await client.query('SELECT 1 FROM wallet_transactions WHERE session_id = $1 AND type = $2', [
      sessionId,
      type,
    ]);
    if (rows[0]) return null;
  }
  if (paymentId != null) {
    const { rows } = await client.query('SELECT 1 FROM wallet_transactions WHERE payment_id = $1', [paymentId]);
    if (rows[0]) return null;
  }

  const newBalance = user.balance + amount;
  const { rows } = await client.query(
    `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, session_id, payment_id, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [userId, type, amount, newBalance, sessionId, paymentId, note, createdBy],
  );
  await client.query('UPDATE users SET wallet_balance = $2 WHERE id = $1', [userId, newBalance]);
  return { balance: newBalance, transaction: toWalletTransaction(rows[0]) };
};

const listTransactions = async (client, userId, limit = 50) => {
  const { rows } = await client.query(
    'SELECT * FROM wallet_transactions WHERE user_id = $1 ORDER BY id DESC LIMIT $2',
    [userId, limit],
  );
  return rows.map(toWalletTransaction);
};

module.exports = { toWalletTransaction, topupLimits, lockUser, applyTransaction, listTransactions };
