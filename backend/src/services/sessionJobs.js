const pool = require('../db');
const { withTransaction } = require('../db/transaction');
const { logger } = require('../logger');
const rules = require('../config/rules');
const { toChargingSession } = require('./chargingSessions');
const notify = require('./notify');
const deviceCommands = require('./deviceCommands');
const { closeAfterUnplug, closeAtLastReading } = require('./sessionClose');

// Job định kỳ cho phiên mà mạch không còn báo gì:
// - mất tín hiệu quá 30 phút -> chốt theo số đo cuối (charging) hoặc tính phí tới bản tin cuối (finished);
// - phiên starting quá 150 giây mà không còn lệnh start chờ ack -> huỷ (no_response, hoặc lý do theo
//   lệnh stop nếu người dùng đã bấm Dừng).
// Giống watchdog: backend mất broker hoặc mới khởi động chưa đủ 30 phút thì chưa kết luận mất tín hiệu.

const MINUTE_MS = rules.MINUTE_MS;

// Khoá cổng trước rồi mới khoá phiên, cùng thứ tự với engine để không deadlock
const lockPortAndSession = async (client, sessionId) => {
  const { rows: ref } = await client.query('SELECT port_id FROM charging_sessions WHERE id = $1', [sessionId]);
  if (!ref[0]) return {};
  const { rows: portRows } = await client.query(
    `SELECT p.*, s.code AS station_code FROM ports p JOIN stations s ON s.id = p.station_id
     WHERE p.id = $1
     FOR UPDATE OF p`,
    [ref[0].port_id],
  );
  const { rows } = await client.query('SELECT * FROM charging_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
  return { port: portRows[0], session: rows[0] };
};

const emit = (session, { session: changed, wallet, command }) => {
  if (command) deviceCommands.dispatch([command]);
  if (changed) notify.sessionUpdated(toChargingSession(changed));
  if (wallet) notify.walletUpdated({ userId: session.user_id, ...wallet });
};

const closeLostSignal = async (now) => {
  const cutoff = new Date(now.getTime() - rules.LOST_SIGNAL_CLOSE_MINUTES * MINUTE_MS);
  const { rows } = await pool.query(
    `SELECT cs.id FROM charging_sessions cs JOIN ports p ON p.id = cs.port_id
     WHERE cs.state IN ('charging', 'finished') AND p.last_seen_at < $1
     ORDER BY cs.id`,
    [cutoff],
  );
  const closed = [];
  for (const { id } of rows) {
    const out = await withTransaction(async (client) => {
      const { port, session } = await lockPortAndSession(client, id);
      if (!session || !port?.last_seen_at || new Date(port.last_seen_at) >= cutoff) return null;
      let result = null;
      if (session.state === 'charging') {
        result = await closeAtLastReading(client, session, { now, endReason: 'lost_signal', needsReview: true });
      } else if (session.state === 'finished') {
        result = await closeAfterUnplug(client, session, { until: port.last_seen_at });
      }
      return result ? { session, result } : null;
    });
    if (out?.result.session) {
      closed.push(id);
      emit(out.session, out.result);
    }
  }
  if (closed.length) logger.warn({ sessionIds: closed }, 'Phiên mất tín hiệu quá 30 phút, đã tự chốt');
  return closed;
};

const STALE_STARTING_SQL = `
  cs.state = 'starting' AND cs.started_at < $1
  AND NOT EXISTS (
    SELECT 1 FROM device_commands dc
    WHERE dc.session_id = cs.id AND dc.action = 'start' AND dc.status = 'pending'
  )`;

const cancelStaleStarting = async (now) => {
  const cutoff = new Date(now.getTime() - rules.START_STALE_SECONDS * 1000);
  const { rows } = await pool.query(`SELECT cs.id FROM charging_sessions cs WHERE ${STALE_STARTING_SQL} ORDER BY cs.id`, [
    cutoff,
  ]);
  const cancelled = [];
  for (const { id } of rows) {
    const out = await withTransaction(async (client) => {
      const { port, session } = await lockPortAndSession(client, id);
      if (!session) return null;
      // Kiểm lại sau khi khoá: engine có thể vừa chuyển phiên sang charging
      const { rows: still } = await client.query(
        `SELECT 1 FROM charging_sessions cs WHERE cs.id = $2 AND ${STALE_STARTING_SQL}`,
        [cutoff, id],
      );
      if (!still[0]) return null;
      // Người dùng đã bấm Dừng trước khi cắm súng -> lý do theo lệnh stop, không đổ cho trụ im
      const cause = session.stop_requested_at ? await deviceCommands.latestStopCause(client, session.id) : null;
      const endReason = cause ? deviceCommands.endReasonForStopCause(cause) : 'no_response';
      return { session, result: await deviceCommands.cancelStarting(client, { port, session, endReason }, now) };
    });
    if (out?.result.session) {
      cancelled.push(id);
      emit(out.session, out.result);
    }
  }
  return cancelled;
};

const runSessionJobs = async ({ now = new Date(), startedAt, brokerConnectedSince }) => {
  if (!brokerConnectedSince) return { lostSignal: [], staleStarting: [] };
  const since = Math.max(startedAt ?? 0, brokerConnectedSince);
  const lostSignal =
    now.getTime() - since >= rules.LOST_SIGNAL_CLOSE_MINUTES * MINUTE_MS ? await closeLostSignal(now) : [];
  const staleStarting = await cancelStaleStarting(now);
  return { lostSignal, staleStarting };
};

module.exports = { runSessionJobs };
