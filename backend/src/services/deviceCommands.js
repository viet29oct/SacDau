const crypto = require('crypto');
const { z } = require('zod');
const { withTransaction } = require('../db/transaction');
const pool = require('../db');
const { logger } = require('../logger');
const rules = require('../config/rules');
const publisher = require('./mqttPublisher');
const { toChargingSession } = require('./chargingSessions');
const notify = require('./notify');
const { cancelSession, closeAtLastReading } = require('./sessionClose');

// Lệnh server -> mạch (docs/contracts.md mục 1): lưu device_commands trước, gửi MQTT sau khi commit.
// Ack đi QoS 0 nên có thể mất; lệnh không có ack/status khớp sau 10 giây thì hết hạn và xử lý
// theo trạng thái mạch (gửi lại stop, hoặc chốt/huỷ phiên).

const ackSchema = z.object({
  commandId: z.string().uuid(),
  portId: z.number().int().positive(),
  result: z.enum(['accepted', 'rejected']),
  reason: z.enum(['fault', 'over_temp', 'busy', 'wrong_session', 'bad_command']).nullable().optional(),
});

const STOP_CAUSE_END_REASON = {
  user: 'user_stop',
  staff: 'staff_stop',
  vehicle_full: 'vehicle_full',
  energy_limit: 'energy_limit',
};

const endReasonForStopCause = (cause) => STOP_CAUSE_END_REASON[cause] ?? 'staff_stop';

// Nguyên nhân của lệnh stop gần nhất do người/server chủ động gửi; reconcile chỉ là gửi lại để
// đối chiếu nên bỏ qua. Không có lệnh nào thì trả null.
const latestStopCause = async (client, sessionId) => {
  const { rows } = await client.query(
    `SELECT stop_cause FROM device_commands
     WHERE session_id = $1 AND action = 'stop' AND stop_cause <> 'reconcile'
     ORDER BY created_at DESC
     LIMIT 1`,
    [sessionId],
  );
  return rows[0]?.stop_cause ?? null;
};

const createCommand = async (
  client,
  { port, sessionId, action, stopCause = null, requestedBy = null, extra = {} },
  now = new Date(),
) => {
  const id = crypto.randomUUID();
  const payload = { commandId: id, portId: port.port_number, action, sessionId, ...extra };
  await client.query(
    `INSERT INTO device_commands
       (id, port_id, session_id, action, payload, stop_cause, requested_by, status, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9)`,
    [
      id,
      port.id,
      sessionId,
      action,
      JSON.stringify(payload),
      stopCause,
      requestedBy,
      now,
      new Date(now.getTime() + rules.COMMAND_TIMEOUT_SECONDS * 1000),
    ],
  );
  return { id, stationCode: port.station_code, payload };
};

const dispatch = (commands) => {
  for (const c of commands) publisher.publish(`stations/${c.stationCode}/cmd`, c.payload);
};

const lockSession = async (client, sessionId) => {
  if (!sessionId) return null;
  const { rows } = await client.query('SELECT * FROM charging_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
  return rows[0] ?? null;
};

// Gửi sự kiện sau khi commit: phiên đổi và kết quả ví (chỉ tới chính tài xế)
const emitChanges = ({ sessions, wallets }) => {
  for (const session of sessions) notify.sessionUpdated(toChargingSession(session));
  for (const w of wallets) notify.walletUpdated(w);
};

const collect = (changes, session, { session: changed, wallet }) => {
  if (changed) changes.sessions.push(changed);
  if (wallet) changes.wallets.push({ userId: session.user_id, ...wallet });
};

const handleAck = async (topic, rawPayload, { now = new Date() } = {}) => {
  const parsed = ackSchema.safeParse(rawPayload);
  if (!parsed.success) {
    logger.warn({ topic, issue: parsed.error.issues[0]?.message }, 'MQTT: ack sai định dạng, bỏ qua');
    return { ignored: 'invalid_payload' };
  }
  const ack = parsed.data;
  const code = String(topic ?? '').split('/')[1];
  const changes = { sessions: [], wallets: [] };

  const outcome = await withTransaction(async (client) => {
    const { rows: portRows } = await client.query(
      `SELECT p.* FROM ports p JOIN stations s ON s.id = p.station_id
       WHERE s.code = $1 AND p.port_number = $2
       FOR UPDATE OF p`,
      [code, ack.portId],
    );
    const port = portRows[0];
    if (!port) return { ignored: 'unknown_port' };

    const { rows: cmdRows } = await client.query(
      'SELECT * FROM device_commands WHERE id = $1 AND port_id = $2 FOR UPDATE',
      [ack.commandId, port.id],
    );
    const command = cmdRows[0];
    if (!command) return { ignored: 'unknown_command' };
    // Ack trễ (lệnh đã hết hạn) hoặc gửi lặp: bản tin status sẽ tự sửa nếu mạch vẫn sạc
    if (command.status !== 'pending') return { ignored: 'already_handled' };

    if (ack.result === 'accepted') {
      await client.query("UPDATE device_commands SET status = 'accepted', acked_at = $2 WHERE id = $1", [command.id, now]);
      return { commandId: command.id, result: ack.result };
    }

    await client.query(
      "UPDATE device_commands SET status = 'rejected', reject_reason = $2, acked_at = $3 WHERE id = $1",
      [command.id, ack.reason ?? null, now],
    );
    const session = await lockSession(client, command.session_id);
    if (session && command.action === 'start' && session.state === 'starting') {
      collect(changes, session, await cancelSession(client, session, { now, endReason: 'start_rejected' }));
    } else if (session && command.action === 'stop') {
      if (session.state === 'charging') {
        const endReason = endReasonForStopCause(command.stop_cause);
        collect(changes, session, await closeAtLastReading(client, session, { now, endReason }));
      } else if (session.state === 'starting') {
        // Đã bấm Dừng trước khi cắm súng: lý do theo người bấm, như khi lệnh stop hết hạn
        const endReason = endReasonForStopCause(command.stop_cause);
        collect(changes, session, await cancelSession(client, session, { now, endReason }));
      }
    }
    return { commandId: command.id, result: ack.result };
  });

  if (outcome.ignored) {
    logger.warn({ topic, commandId: ack.commandId, reason: outcome.ignored }, 'MQTT: bỏ qua ack');
    return outcome;
  }
  emitChanges(changes);
  return outcome;
};

const expireOne = (commandId, now, changes, resend) =>
  withTransaction(async (client) => {
    const { rows: refRows } = await client.query('SELECT port_id FROM device_commands WHERE id = $1', [commandId]);
    if (!refRows[0]) return false;
    const { rows: portRows } = await client.query(
      `SELECT p.*, s.code AS station_code FROM ports p JOIN stations s ON s.id = p.station_id
       WHERE p.id = $1
       FOR UPDATE OF p`,
      [refRows[0].port_id],
    );
    const port = portRows[0];
    const { rows: cmdRows } = await client.query('SELECT * FROM device_commands WHERE id = $1 FOR UPDATE', [commandId]);
    const command = cmdRows[0];
    if (command.status !== 'pending') return false;

    await client.query("UPDATE device_commands SET status = 'expired' WHERE id = $1", [command.id]);
    const session = await lockSession(client, command.session_id);

    if (command.action === 'start') {
      if (session?.state === 'starting') {
        collect(changes, session, await cancelSession(client, session, { now, endReason: 'no_response' }));
      }
    } else if (command.action === 'stop' && session) {
      const deviceAlive = port.last_seen_at && new Date(port.last_seen_at) > new Date(command.created_at);
      if (session.state === 'charging' && deviceAlive) {
        // Mạch vẫn gửi bản tin nhưng không nhận stop (mất gói) -> gửi lại, chưa chốt
        resend.push(
          await createCommand(
            client,
            {
              port,
              sessionId: session.id,
              action: 'stop',
              stopCause: command.stop_cause,
              requestedBy: command.requested_by,
            },
            now,
          ),
        );
      } else if (session.state === 'charging') {
        const endReason = endReasonForStopCause(command.stop_cause);
        collect(changes, session, await closeAtLastReading(client, session, { now, endReason }));
      } else if (session.state === 'starting') {
        // Bấm Dừng trước khi cắm súng mà mạch không thực hiện: vẫn là người dừng, không phải trụ im (mục 5)
        const endReason = endReasonForStopCause(command.stop_cause);
        collect(changes, session, await cancelSession(client, session, { now, endReason }));
      }
    }
    return true;
  });

const expireCommands = async ({ now = new Date() } = {}) => {
  const { rows } = await pool.query(
    "SELECT id FROM device_commands WHERE status = 'pending' AND expires_at <= $1 ORDER BY expires_at LIMIT 100",
    [now],
  );
  let expired = 0;
  for (const { id } of rows) {
    const changes = { sessions: [], wallets: [] };
    const resend = [];
    let done = false;
    try {
      done = await expireOne(id, now, changes, resend);
    } catch (err) {
      logger.error({ err, commandId: id }, 'Lệnh hết hạn: xử lý lỗi');
      continue;
    }
    if (done) expired += 1;
    dispatch(resend);
    emitChanges(changes);
  }
  return { expired };
};

module.exports = { createCommand, dispatch, handleAck, expireCommands, endReasonForStopCause, latestStopCause };
