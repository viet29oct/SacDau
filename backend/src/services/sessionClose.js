const { logger } = require('../logger');
const rules = require('../config/rules');
const wallet = require('./wallet');
const { energyCostOf } = require('./sessionBilling');

// Các cách kết thúc phiên, dùng chung cho engine, ack/hết hạn lệnh, job mất tín hiệu và đóng tay.
// Người gọi đã khoá cổng rồi khoá phiên. Mỗi UPDATE có điều kiện theo state -> phiên đã bị nơi khác
// chốt thì trả session null và không trừ ví lần nữa.

const MINUTE_MS = rules.MINUTE_MS;
const FEE_ELIGIBLE_REASONS = ['energy_limit', 'user_stop', 'vehicle_full'];

const charge = async (client, session, type, amount) => {
  if (amount <= 0 || !session.user_id) return null;
  const result = await wallet.applyTransaction(client, { userId: session.user_id, type, amount: -amount, sessionId: session.id });
  if (result && result.balance < 0) {
    logger.warn({ sessionId: session.id, balance: result.balance, type }, 'Ví âm sau khi trừ tiền phiên');
  }
  return result;
};

// Tiền tính từ số kWh đã ghi trong phiên. Có số đo mới thì người gọi cộng vào phiên trước (sessionBilling).
const finishSession = async (client, session, { now, endReason, nextState, needsReview = false }) => {
  const energyCost = energyCostOf(session);
  const closing = nextState === 'closed';
  const { rows } = await client.query(
    `UPDATE charging_sessions
     SET energy_cost = $2, end_reason = $3, finished_at = $4, state = $5, idle_since = NULL,
         needs_review = needs_review OR $6,
         ended_at = CASE WHEN $7 THEN $4 ELSE ended_at END,
         idle_minutes = CASE WHEN $7 THEN 0 ELSE idle_minutes END,
         idle_fee = CASE WHEN $7 THEN 0 ELSE idle_fee END,
         cost = CASE WHEN $7 THEN $2 ELSE cost END
     WHERE id = $1 AND ended_at IS NULL AND state IN ('starting', 'charging')
     RETURNING *`,
    [session.id, energyCost, endReason, now, nextState, needsReview, closing],
  );
  if (!rows[0]) return { session: null, wallet: null };
  return { session: rows[0], wallet: await charge(client, rows[0], 'charge', energyCost) };
};

const idleFeeAfter = (elapsedMinutes) => {
  const minutes = Math.max(0, elapsedMinutes - rules.IDLE_GRACE_MINUTES);
  const idleMinutes = Math.min(minutes, rules.IDLE_FEE_CAP / rules.IDLE_FEE_PER_MIN);
  return { idleMinutes, idleFee: idleMinutes * rules.IDLE_FEE_PER_MIN };
};

// Phí chiếm chỗ chỉ tính khi phiên dừng vì lý do phía tài xế/xe; lỗi trụ thì không.
const idleFeeFor = (session, until) => {
  if (!FEE_ELIGIBLE_REASONS.includes(session.end_reason) || !session.finished_at) return { idleMinutes: 0, idleFee: 0 };
  const elapsed = Math.floor((new Date(until).getTime() - new Date(session.finished_at).getTime()) / MINUTE_MS);
  return idleFeeAfter(elapsed);
};

const closeAfterUnplug = async (client, session, { until }) => {
  const { idleMinutes, idleFee } = idleFeeFor(session, until);
  const { rows } = await client.query(
    `UPDATE charging_sessions
     SET state = 'closed', ended_at = $2, idle_minutes = $3, idle_fee = $4, cost = COALESCE(energy_cost, 0) + $4
     WHERE id = $1 AND state = 'finished'
     RETURNING *`,
    [session.id, until, idleMinutes, idleFee],
  );
  if (!rows[0]) return { session: null, wallet: null };
  return { session: rows[0], wallet: await charge(client, rows[0], 'idle_fee', idleFee) };
};

const cancelSession = async (client, session, { now, endReason }) => {
  const { rows } = await client.query(
    `UPDATE charging_sessions
     SET state = 'cancelled', ended_at = $2, end_reason = $3, energy_kwh = 0, energy_cost = 0,
         idle_minutes = 0, idle_fee = 0, cost = 0
     WHERE id = $1 AND state = 'starting'
     RETURNING *`,
    [session.id, now, endReason],
  );
  return { session: rows[0] ?? null, wallet: null };
};

const closeAtLastReading = (client, session, { now, endReason, needsReview = false }) =>
  finishSession(client, session, { now, endReason, nextState: 'closed', needsReview });

module.exports = { idleFeeAfter, finishSession, closeAfterUnplug, cancelSession, closeAtLastReading };
