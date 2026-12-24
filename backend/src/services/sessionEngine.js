const { z } = require('zod');
const { withTransaction } = require('../db/transaction');
const { logger } = require('../logger');
const rules = require('../config/rules');
const { toChargingSession } = require('./chargingSessions');
const notify = require('./notify');
const deviceCommands = require('./deviceCommands');
const { announceHoldClosed, cancelHoldById, closeHold } = require('./bookings');
const { addEnergy, isLimitReached, offlineCutoff, saveEnergy } = require('./sessionBilling');
const { closeAfterUnplug, finishSession } = require('./sessionClose');

// Engine xử lý bản tin status của mạch 2 chiều — đặc tả: docs/LUONG_NGHIEP_VU.md, docs/contracts.md mục 1.
// Tách khỏi kết nối MQTT để test gọi thẳng, không cần broker.
//
// Nguyên tắc:
// - Engine không tự mở phiên: phiên do server tạo (POST /sessions) rồi gửi lệnh start, mạch báo lại
//   kèm sessionId. Bản tin của phiên lạ mà đang cấp điện -> gửi stop reconcile.
// - Mọi trạng thái tính theo giờ server (tham số `now`); giờ thiết bị chỉ lưu telemetry.recorded_at.
// - Khoá cổng rồi khoá phiên (FOR UPDATE) mỗi bản tin, cùng thứ tự với route/job -> không giẫm nhau.
// - Phiên đã chốt không mở lại, không trừ ví thêm; kWh mạch báo thêm chỉ ghi vào unbilled_energy_kwh.

const { MINUTE_MS } = rules;

const payloadSchema = z.object({
  stationId: z.string().trim().min(1).max(50),
  portId: z.number().int().positive(),
  status: z.enum(['idle', 'plugged', 'charging', 'finished', 'fault']),
  sessionId: z.number().int().positive().nullable().optional(),
  stopReason: z
    .enum(['energy_limit', 'remote_stop', 'offline_timeout', 'unplugged', 'over_temp', 'fault', 'plug_timeout'])
    .nullable()
    .optional(),
  powerKw: z.number().min(0).max(rules.MAX_DEVICE_POWER_KW + 0.5).nullable().optional(),
  energyKwh: z.number().min(0).max(100000).nullable().optional(),
  temperature: z.number().min(-50).max(200).nullable().optional(),
  humidity: z.number().min(0).max(100).nullable().optional(),
  timestamp: z.string().nullable().optional(),
});

const round3 = (value) => Math.round(value * 1000) / 1000;
const has = (value) => value !== null && value !== undefined;

// Giờ thiết bị chỉ được tin khi lệch <= 5' so với server (NTP lỗi -> 1970, đồng hồ trôi...)
const resolveRecordedAt = (timestamp, now) => {
  if (!timestamp) return now;
  const device = new Date(timestamp);
  if (Number.isNaN(device.getTime())) return now;
  return Math.abs(device.getTime() - now.getTime()) <= rules.DEVICE_CLOCK_SKEW_MINUTES * MINUTE_MS ? device : now;
};

// Điện năng tăng có hợp lý không (không vượt công suất cổng × thời gian kể từ lần nhận số điện trước)
const isPlausibleIncrease = (delta, sinceTime, now, maxPowerKw) => {
  const elapsedMs = Math.max(now.getTime() - new Date(sinceTime).getTime(), 0) + rules.ENERGY_LATE_SECONDS * 1000;
  const hours = elapsedMs / (60 * MINUTE_MS);
  return delta <= maxPowerKw * hours + rules.ENERGY_TOLERANCE_KWH;
};

const DIRECT_END_REASONS = {
  energy_limit: 'energy_limit',
  offline_timeout: 'offline_timeout',
  unplugged: 'unplugged',
  over_temp: 'over_temp',
  fault: 'device_fault',
};
const FEE_ELIGIBLE_REASONS = ['energy_limit', 'user_stop', 'vehicle_full'];

// Lý do kết thúc phiên từ stopReason mạch gửi. remote_stop = mạch dừng theo lệnh stop của server ->
// lấy nguyên nhân từ lệnh stop gần nhất (bỏ qua reconcile); không tìm thấy lệnh thì chờ admin xem.
const mapStopReason = async (client, session, stopReason, status) => {
  if (DIRECT_END_REASONS[stopReason]) return { endReason: DIRECT_END_REASONS[stopReason], needsReview: false };
  if (stopReason === 'remote_stop') {
    const cause = await deviceCommands.latestStopCause(client, session.id);
    if (!cause) return { endReason: 'staff_stop', needsReview: true };
    return { endReason: deviceCommands.endReasonForStopCause(cause), needsReview: false };
  }
  if (!stopReason && status === 'fault') return { endReason: 'device_fault', needsReview: false };
  if (!stopReason && status === 'finished') return { endReason: 'device_fault', needsReview: true };
  // TODO(spec): bảng 5.7 không có tổ hợp này (vd plug_timeout khi đang sạc) -> tạm device_fault, chờ admin xem
  logger.warn({ sessionId: session.id, stopReason, status }, 'MQTT: stopReason không có trong bảng, gắn needsReview');
  return { endReason: 'device_fault', needsReview: true };
};

const track = (events, row) => {
  if (row) events.sessions.set(row.id, row);
  return row;
};

const applyClose = (events, session, outcome) => {
  track(events, outcome.session);
  if (outcome.wallet) events.wallets.push({ userId: session.user_id, ...outcome.wallet });
  if (outcome.command) events.commands.push(outcome.command);
  return outcome.session;
};

// Server không nhận bản tin một lúc rồi mới biết trụ đã dừng: đoán giờ hết điện theo công suất gần nhất,
// không thì điện chạy trước mốc đổi giá bị tính theo giờ nối lại mạng.
const estimatePowerOff = async (client, port, session, { deltaKwh, from, prevSeenAt, now }) => {
  const { rows } = await client.query(
    `SELECT power_kw FROM telemetry
     WHERE port_id = $1 AND status = 'charging' AND recorded_at >= $2
     ORDER BY recorded_at DESC, id DESC LIMIT 1`,
    [port.id, session.started_at],
  );
  const measured = Number(rows[0]?.power_kw ?? 0);
  const power = measured > rules.IDLE_POWER_KW ? measured : Number(port.max_power_kw);
  const after = (kw) => from.getTime() + (deltaKwh / kw) * 60 * MINUTE_MS;
  const guess = Math.min(offlineCutoff(new Date(prevSeenAt), now).getTime(), after(power));
  // Chạy hết công suất cũng phải lâu hơn mức đó: trụ không tự ngắt, chỉ server mất bản tin
  return new Date(Math.min(now.getTime(), Math.max(guess, after(Number(port.max_power_kw)))));
};

// Lúc điện ngừng chạy, để chia số điện mới theo khung giá
const energyUntil = async (client, port, session, payload, { deltaKwh, from, prevSeenAt, now }) => {
  if (payload.status === 'charging') return now;
  let to = now;
  if (payload.stopReason === 'offline_timeout') {
    to = offlineCutoff(new Date(prevSeenAt ?? from), now);
  } else if (prevSeenAt && now.getTime() - new Date(prevSeenAt).getTime() > rules.OFFLINE_AFTER_SECONDS * 1000) {
    to = await estimatePowerOff(client, port, session, { deltaKwh, from, prevSeenAt, now });
  }
  return to < from ? from : to;
};

// Cập nhật điện năng của phiên starting/charging (mục 5.3). Vượt số kWh hoặc số tiền của phiên thì chỉ
// tính tới giới hạn, phần dư ghi hao hụt. Trả dòng phiên mới nhất.
const updateEnergy = async (client, port, session, payload, prevSeenAt, now, events) => {
  const reported = payload.energyKwh;
  // Phần đã ghi hao hụt cũng là điện mạch đã báo ở bản tin trước
  const stored = round3(Number(session.energy_kwh) + Number(session.unbilled_energy_kwh));
  if (!has(reported) || reported < stored) return session;
  if (reported === stored) {
    const { rows } = await client.query('UPDATE charging_sessions SET energy_at = $2 WHERE id = $1 RETURNING *', [
      session.id,
      now,
    ]);
    return rows[0];
  }

  // Heartbeat trước lúc bắt đầu phiên không phải mốc điện chạy, nên lấy giờ muộn hơn
  const from = new Date(
    session.energy_at ?? Math.max(new Date(session.started_at).getTime(), new Date(prevSeenAt ?? 0).getTime()),
  );
  if (!isPlausibleIncrease(reported - stored, from, now, Number(port.max_power_kw))) {
    logger.warn({ sessionId: session.id, stored, reported }, 'MQTT: điện năng tăng vô lý');
    // Giữ mốc cũ: dời tới now thì số đúng ở bản tin sau cũng bị coi là tăng vô lý
    const { rows } = await client.query(
      'UPDATE charging_sessions SET needs_review = true, energy_at = COALESCE(energy_at, $2) WHERE id = $1 RETURNING *',
      [session.id, from],
    );
    return track(events, rows[0]);
  }

  const deltaKwh = reported - stored;
  const to = await energyUntil(client, port, session, payload, { deltaKwh, from, prevSeenAt, now });
  const energy = addEnergy(session, { deltaKwh, from, to });
  return track(events, await saveEnergy(client, session.id, energy, now));
};

// Có điện vào xe thì lượt giữ mới xong. Lượt ở cổng khác phải khoá cổng đó nên để sau khi commit.
const completeHold = async (client, port, session, now, events) => {
  const { rows } = await client.query(
    "SELECT * FROM bookings WHERE user_id = $1 AND status = 'confirmed' AND end_time > $2",
    [session.user_id, session.started_at],
  );
  for (const hold of rows) {
    if (hold.port_id !== port.id) events.otherHoldIds.push(hold.id);
    else events.closedHolds.push(await closeHold(client, { hold, port, status: 'completed' }, now));
  }
};

const releaseOtherHold = async (id) => {
  try {
    const closed = await cancelHoldById(id, { reason: 'Đã sạc ở cổng khác', allowOverdue: true });
    if (closed) announceHoldClosed(closed);
  } catch (err) {
    // Phiên đã chạy nên không được làm hỏng bản tin; lượt còn sót thì job hết hạn dọn
    logger.error({ err, bookingId: id }, 'không huỷ được lượt giữ ở cổng khác');
  }
};

const createStop = async (client, port, session, stopCause, now, events) => {
  events.commands.push(
    await deviceCommands.createCommand(client, { port, sessionId: session.id, action: 'stop', stopCause }, now),
  );
};

// Đang sạc: phát hiện pin đầy (5.5a) và chạm giới hạn tiền (5.5b) -> server tự gửi stop, mỗi phiên 1 lần
const checkWhileCharging = async (client, port, session, payload, now, events) => {
  const power = payload.powerKw;
  let idleSince = session.idle_since;
  let stopRequestedAt = session.stop_requested_at;
  if (has(power)) idleSince = power <= rules.IDLE_POWER_KW ? idleSince ?? now : null;

  const stops = [];
  if (idleSince && now.getTime() - new Date(idleSince).getTime() >= rules.IDLE_DETECT_MINUTES * MINUTE_MS && !stopRequestedAt) {
    stopRequestedAt = now;
    stops.push('vehicle_full');
    events.alerts.push({
      type: 'vehicle_full',
      portId: port.id,
      sessionId: session.id,
      driverId: session.user_id,
      message: `Xe ở cổng ${port.port_number} đã đầy pin, trụ sẽ dừng sạc`,
    });
  }
  if (
    payload.status === 'charging' &&
    isLimitReached(session, now) &&
    !stopRequestedAt
  ) {
    stopRequestedAt = now;
    stops.push('energy_limit');
  }

  if (idleSince !== session.idle_since || stopRequestedAt !== session.stop_requested_at) {
    const { rows } = await client.query(
      'UPDATE charging_sessions SET idle_since = $2, stop_requested_at = $3 WHERE id = $1 RETURNING *',
      [session.id, idleSince, stopRequestedAt],
    );
    track(events, rows[0]);
  }
  for (const cause of stops) await createStop(client, port, session, cause, now, events);
};

// Phiên đã chốt mà mạch còn báo thêm kWh: chỉ ghi hao hụt, không trừ ví, không mở lại (5.6)
const recordShortfall = async (client, session, payload, events) => {
  const reported = payload.energyKwh;
  if (!has(reported) || reported <= Number(session.energy_kwh)) return;
  const { rows } = await client.query(
    `UPDATE charging_sessions SET unbilled_energy_kwh = $2
     WHERE id = $1 AND unbilled_energy_kwh < $2 RETURNING *`,
    [session.id, round3(reported - Number(session.energy_kwh))],
  );
  track(events, rows[0]);
};

// Stop reconcile: mạch cấp điện cho phiên không còn hợp lệ. Không gửi trùng khi đã có stop đang chờ.
const reconcileStop = async (client, port, sessionRowId, reportedSessionId, now, events) => {
  const { rows } = await client.query(
    `SELECT 1 FROM device_commands
     WHERE port_id = $1 AND action = 'stop' AND status = 'pending' AND payload->>'sessionId' = $2`,
    [port.id, String(reportedSessionId)],
  );
  if (rows[0]) return false;
  events.commands.push(
    await deviceCommands.createCommand(
      client,
      { port, sessionId: sessionRowId, action: 'stop', stopCause: 'reconcile', extra: { sessionId: reportedSessionId } },
      now,
    ),
  );
  return true;
};

// Đã yêu cầu dừng mà mạch vẫn báo charging: lệnh stop cũ có thể đã bị coi là nhận hoặc đã hết hạn
// (vd lúc mạch còn chờ cắm súng) -> gửi lại, trừ khi còn lệnh stop đang chờ.
const resendStopIfMissing = async (client, port, session, now, events) => {
  const { rows } = await client.query(
    "SELECT 1 FROM device_commands WHERE session_id = $1 AND action = 'stop' AND status = 'pending'",
    [session.id],
  );
  if (rows[0]) return;
  const cause = (await deviceCommands.latestStopCause(client, session.id)) ?? 'user';
  await createStop(client, port, session, cause, now, events);
};

// Trụ mất mạng lúc chờ rút súng: chỉ tính phí tới bản tin cuối trước khi mất mạng (mục 7)
const unplugUntil = (prevSeenAt, now) =>
  prevSeenAt && now.getTime() - new Date(prevSeenAt).getTime() > rules.OFFLINE_AFTER_SECONDS * 1000
    ? new Date(prevSeenAt)
    : now;

// Phiên finished đang chờ rút súng: báo 1 lần khi vừa qua 15 phút ân hạn (5.5c)
const checkIdleFeeStart = (port, session, prevSeenAt, now, events) => {
  if (!FEE_ELIGIBLE_REASONS.includes(session.end_reason) || !session.finished_at) return;
  const finishedMs = new Date(session.finished_at).getTime();
  const graceMs = rules.IDLE_GRACE_MINUTES * MINUTE_MS;
  const prevMs = new Date(prevSeenAt ?? session.finished_at).getTime();
  if (prevMs - finishedMs < graceMs && now.getTime() - finishedMs >= graceMs) {
    events.alerts.push({
      type: 'idle_fee_started',
      portId: port.id,
      sessionId: session.id,
      driverId: session.user_id,
      message: `Bắt đầu tính phí chiếm chỗ ${rules.IDLE_FEE_PER_MIN.toLocaleString('vi-VN')}đ/phút ở cổng ${port.port_number}`,
    });
  }
};

const ignoreUnlisted = (session, payload) => {
  // TODO(spec): tổ hợp trạng thái phiên / bản tin không có trong bảng 5.2 -> bỏ qua
  logger.warn(
    { sessionId: session.id, state: session.state, status: payload.status, stopReason: payload.stopReason },
    'MQTT: tổ hợp trạng thái không có trong đặc tả, bỏ qua',
  );
};

// Máy trạng thái mục 5.2
const processMessage = async (client, port, payload, session, prevSeenAt, now, events) => {
  const { status } = payload;
  const stopReason = payload.stopReason ?? null;
  const reportedId = payload.sessionId ?? null;
  const finish = async (target, { endReason, needsReview = false, nextState }) =>
    applyClose(
      events,
      target,
      await finishSession(client, target, {
        now,
        endReason,
        needsReview,
        // Trụ lỗi không báo được lúc rút súng, để finished thì phiên treo mãi
        nextState: nextState ?? (['idle', 'fault'].includes(status) ? 'closed' : 'finished'),
      }),
    );
  const cancel = async (endReason) =>
    applyClose(events, session, await deviceCommands.cancelStarting(client, { port, session, endReason }, now));
  const updated = (target) => updateEnergy(client, port, target, payload, prevSeenAt, now, events);

  if (reportedId === null) {
    if (!session) {
      if (status === 'charging') logger.warn({ portId: port.id }, 'MQTT: charging thiếu sessionId (firmware cũ)');
    } else if (session.state === 'charging') {
      // Mạch khởi động lại giữa phiên: mất bộ đếm, chỉ tính phần đã ghi nhận
      await finish(session, { endReason: 'device_restart' });
    } else if (session.state === 'finished' && (status === 'idle' || status === 'fault')) {
      applyClose(events, session, await closeAfterUnplug(client, session, { until: unplugUntil(prevSeenAt, now) }));
    }
    return;
  }

  if (!session) {
    if (status === 'charging') {
      const sent = await reconcileStop(client, port, null, reportedId, now, events);
      // TODO(spec): phiếu không nói có báo lại mỗi bản tin không; chỉ báo khi vừa tạo lệnh dừng (đúng câu "đã gửi lệnh dừng")
      if (sent) {
        events.alerts.push({
          type: 'unexpected_charging',
          portId: port.id,
          sessionId: reportedId,
          message: `Cổng ${port.port_number} báo đang sạc phiên #${reportedId} mà server không có, đã gửi lệnh dừng`,
        });
      }
    } else {
      logger.warn({ portId: port.id, sessionId: reportedId, status }, 'MQTT: sessionId không khớp phiên nào, bỏ qua');
    }
    return;
  }

  switch (session.state) {
    case 'starting': {
      if (stopReason === 'plug_timeout') {
        await cancel('plug_timeout');
      } else if (status === 'charging') {
        const { rows } = await client.query(
          "UPDATE charging_sessions SET state = 'charging' WHERE id = $1 AND state = 'starting' RETURNING *",
          [session.id],
        );
        track(events, rows[0]);
        await completeHold(client, port, session, now, events);
        const row = await updated(rows[0]);
        if (row.stop_requested_at) await resendStopIfMissing(client, port, row, now, events);
      } else if ((status === 'idle' || status === 'plugged') && stopReason === null) {
        // Chưa cắm / đã cắm chờ điện: bằng chứng lệnh start đã ghi ở bước trước
      } else if ((status === 'idle' || status === 'plugged') && stopReason === 'remote_stop') {
        const mapped = await mapStopReason(client, session, stopReason, status);
        // Số kWh mạch báo cũng phải qua updateEnergy: cắt theo max_energy_kwh, chặn mức tăng vô lý
        const row = await updated(session);
        if (Number(row.energy_kwh) > 0) {
          await completeHold(client, port, row, now, events);
          await finish(row, {
            ...mapped,
            needsReview: mapped.needsReview || row.needs_review,
          });
        } else {
          // Dừng trước khi cắm súng: chưa có điện nào, coi như phiên không bắt đầu được
          await cancel(mapped.endReason);
        }
      } else if (status === 'fault') {
        await cancel('start_rejected');
      } else if (status === 'finished') {
        const row = await updated(session);
        if (Number(row.energy_kwh) > 0) await completeHold(client, port, row, now, events);
        await finish(row, await mapStopReason(client, row, stopReason, status));
      } else {
        ignoreUnlisted(session, payload);
      }
      return;
    }
    case 'charging': {
      if (status === 'charging') {
        const row = await updated(session);
        await checkWhileCharging(client, port, row, payload, now, events);
        if (session.stop_requested_at) await resendStopIfMissing(client, port, row, now, events);
      } else if (status === 'finished' || status === 'fault') {
        const row = await updated(session);
        const mapped = await mapStopReason(client, row, stopReason, status);
        await finish(row, mapped);
      } else if (status === 'idle') {
        const row = await updated(session);
        const mapped =
          stopReason && !['unplugged', 'plug_timeout'].includes(stopReason)
            ? await mapStopReason(client, row, stopReason, status)
            : { endReason: 'unplugged' };
        await finish(row, { ...mapped, nextState: 'closed' });
      } else if (status === 'plugged') {
        await finish(session, { endReason: 'device_restart', nextState: 'finished' });
      }
      return;
    }
    case 'finished': {
      if (status === 'fault') await recordShortfall(client, session, payload, events);
      if (status === 'idle' || status === 'fault') {
        applyClose(events, session, await closeAfterUnplug(client, session, { until: unplugUntil(prevSeenAt, now) }));
        return;
      }
      await recordShortfall(client, session, payload, events);
      if (status === 'charging') await reconcileStop(client, port, session.id, session.id, now, events);
      else checkIdleFeeStart(port, session, prevSeenAt, now, events);
      return;
    }
    case 'closed': {
      await recordShortfall(client, session, payload, events);
      if (status === 'charging') await reconcileStop(client, port, session.id, session.id, now, events);
      return;
    }
    case 'cancelled': {
      await recordShortfall(client, session, payload, events);
      if (status !== 'charging') return;
      await reconcileStop(client, port, session.id, session.id, now, events);
      return;
    }
    default:
      ignoreUnlisted(session, payload);
  }
};

const recordIncidents = async (client, port, status, now, events) => {
  // Thiết bị gửi được bản tin -> sự cố offline (nếu có) đã phục hồi
  const { rows: recovered } = await client.query(
    `UPDATE incidents SET recovered_at = $2
     WHERE port_id = $1 AND type = 'offline' AND resolved_at IS NULL AND recovered_at IS NULL RETURNING id`,
    [port.id, now],
  );
  if (recovered[0]) events.portOnlineAgain = true;

  if (status === 'fault') {
    const { rows } = await client.query(
      `INSERT INTO incidents (port_id, type, opened_at) VALUES ($1, 'fault', $2)
       ON CONFLICT (port_id, type) WHERE resolved_at IS NULL DO UPDATE SET recovered_at = NULL
       RETURNING (xmax = 0) AS inserted, recovered_at`,
      [port.id, now],
    );
    if (rows[0]?.inserted || port.status !== 'fault') {
      events.alerts.push({ type: 'port_fault', portId: port.id, message: `Cổng ${port.port_number} báo lỗi` });
    }
  } else if (port.status === 'fault') {
    await client.query(
      `UPDATE incidents SET recovered_at = $2
       WHERE port_id = $1 AND type = 'fault' AND resolved_at IS NULL AND recovered_at IS NULL`,
      [port.id, now],
    );
  }
};

// Mở sự cố điều kiện nếu chưa có sự cố mở cùng loại; đã có mà đang "phục hồi" thì mở lại.
// Chỉ báo quản lý khi sự cố mới mở hoặc vừa quay lại, không báo mỗi bản tin.
const openConditionIncident = async (client, port, type, detail, now, events, alertType, message) => {
  const { rows } = await client.query(
    `INSERT INTO incidents (port_id, type, opened_at, detail) VALUES ($1, $2, $3, $4)
     ON CONFLICT (port_id, type) WHERE resolved_at IS NULL
     DO UPDATE SET recovered_at = NULL, detail = EXCLUDED.detail
     RETURNING (xmax = 0) AS inserted,
       (SELECT recovered_at FROM incidents WHERE port_id = $1 AND type = $2 AND resolved_at IS NULL) AS was_recovered`,
    [port.id, type, now, detail],
  );
  if (rows[0]?.inserted || rows[0]?.was_recovered) {
    events.alerts.push({ type: alertType, portId: port.id, message: `Cổng ${port.port_number}: ${message}` });
  }
};

const recoverConditionIncident = (client, port, type, now) =>
  client.query(
    `UPDATE incidents SET recovered_at = $3
     WHERE port_id = $1 AND type = $2 AND resolved_at IS NULL AND recovered_at IS NULL`,
    [port.id, type, now],
  );

// Số lần công suất nhảy trong cửa sổ gần nhất, chỉ xét bản tin `charging`. Một lần nhảy là một đoạn
// đi cùng chiều gồm các bước lệch >= POWER_SWING_KW: vặn tăng dần 0 -> 22 kW chỉ là 1 lần, vặn lên
// xuống qua lại mới thành nhiều lần. Bước nhỏ hơn ngưỡng bỏ qua, không cắt đoạn.
// Cửa sổ tính theo recorded_at của bản tin hiện tại (cùng đồng hồ với các dòng đã ghi), vì recorded_at
// là giờ thiết bị khi lệch <= 5': lấy giờ server thì thiết bị chậm hơn 60 giây sẽ không có dòng nào.
// Đọc lại telemetry vừa ghi nên bản tin hiện tại đã nằm trong cửa sổ.
const countPowerSwings = async (client, portId, recordedAt, maxPowerKw) => {
  const { rows } = await client.query(
    `SELECT power_kw FROM telemetry
     WHERE port_id = $1 AND status = 'charging' AND power_kw IS NOT NULL
       AND recorded_at >= $2 AND recorded_at <= $3
     ORDER BY recorded_at, id`,
    [portId, new Date(recordedAt.getTime() - rules.POWER_SWING_WINDOW_SECONDS * 1000), recordedAt],
  );
  // Cổng công suất lớn dao động tuyệt đối lớn hơn: ngưỡng theo tỉ lệ công suất cổng, tối thiểu POWER_SWING_KW
  const step = Math.max(rules.POWER_SWING_KW, rules.POWER_SWING_RATIO * maxPowerKw);
  let swings = 0;
  let lastDirection = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const delta = Number(rows[i].power_kw) - Number(rows[i - 1].power_kw);
    if (Math.abs(delta) < step) continue;
    const direction = Math.sign(delta);
    if (direction !== lastDirection) swings += 1;
    lastDirection = direction;
  }
  return swings;
};

const recordConditionIncidents = async (client, port, payload, now, events) => {
  const { temperature, humidity } = payload;
  if (temperature !== null && temperature !== undefined) {
    if (temperature >= rules.OVERHEAT_WARN_C) {
      await openConditionIncident(
        client, port, 'overheat', `Nhiệt độ ${temperature}°C (ngưỡng ${rules.OVERHEAT_WARN_C}°C)`, now, events,
        'port_overheat', `nhiệt độ ${temperature}°C, quá ngưỡng ${rules.OVERHEAT_WARN_C}°C`,
      );
    } else if (temperature < rules.OVERHEAT_WARN_C - rules.CONDITION_HYSTERESIS) {
      await recoverConditionIncident(client, port, 'overheat', now);
    }
  }

  if (humidity !== null && humidity !== undefined) {
    if (humidity >= rules.HIGH_HUMIDITY_PCT) {
      await openConditionIncident(
        client, port, 'high_humidity', `Độ ẩm ${humidity}% (ngưỡng ${rules.HIGH_HUMIDITY_PCT}%)`, now, events,
        'port_high_humidity', `độ ẩm ${humidity}%, quá ngưỡng ${rules.HIGH_HUMIDITY_PCT}%`,
      );
    } else if (humidity < rules.HIGH_HUMIDITY_PCT - rules.CONDITION_HYSTERESIS) {
      await recoverConditionIncident(client, port, 'high_humidity', now);
    }
  }

  if (payload.powerKw === null || payload.powerKw === undefined) return;
  const swings = await countPowerSwings(client, port.id, resolveRecordedAt(payload.timestamp, now), Number(port.max_power_kw));
  if (payload.status === 'charging' && swings >= rules.POWER_SWING_COUNT) {
    await openConditionIncident(
      client, port, 'power_unstable',
      `Công suất nhảy ${swings} lần trong ${rules.POWER_SWING_WINDOW_SECONDS} giây (mỗi lần lệch ≥ ${Math.max(rules.POWER_SWING_KW, rules.POWER_SWING_RATIO * Number(port.max_power_kw))} kW)`,
      now, events, 'port_power_unstable', 'công suất sạc dao động liên tục',
    );
  } else if (swings === 0) {
    await recoverConditionIncident(client, port, 'power_unstable', now);
  }
};

// Xử lý 1 bản tin status. Trả { ignored } nếu bỏ qua, hoặc { portId, sessionIds, commands } để test kiểm tra.
const handleMessage = async (topic, rawPayload, { now = new Date() } = {}) => {
  const parsed = payloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    logger.warn({ topic, issue: parsed.error.issues[0]?.message }, 'MQTT: payload sai định dạng, bỏ qua');
    return { ignored: 'invalid_payload' };
  }
  const payload = parsed.data;
  const topicCode = String(topic ?? '').split('/')[1];
  if (topicCode !== payload.stationId) {
    logger.warn({ topic, stationId: payload.stationId }, 'MQTT: stationId không khớp topic, bỏ qua');
    return { ignored: 'topic_mismatch' };
  }

  const events = {
    sessions: new Map(),
    wallets: [],
    alerts: [],
    commands: [],
    closedHolds: [],
    otherHoldIds: [],
    portOnlineAgain: false,
  };
  const result = await withTransaction(async (client) => {
    const { rows: portRows } = await client.query(
      `SELECT p.*, s.code AS station_code, s.owner_id FROM ports p JOIN stations s ON s.id = p.station_id
       WHERE s.code = $1 AND p.port_number = $2
       FOR UPDATE OF p`,
      [payload.stationId, payload.portId],
    );
    const port = portRows[0];
    if (!port) return null;
    const prevSeenAt = port.last_seen_at;

    await client.query(
      `INSERT INTO telemetry (station_id, port_id, status, power_kw, energy_kwh, temperature, humidity, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        port.station_id,
        port.id,
        payload.status,
        payload.powerKw ?? null,
        payload.energyKwh ?? null,
        payload.temperature ?? null,
        payload.humidity ?? null,
        resolveRecordedAt(payload.timestamp, now),
      ],
    );
    await client.query('UPDATE ports SET status = $1, last_seen_at = $2 WHERE id = $3', [payload.status, now, port.id]);
    await recordIncidents(client, port, payload.status, now, events);
    await recordConditionIncidents(client, port, payload, now, events);

    const reportedId = payload.sessionId ?? null;
    const { rows: sessionRows } =
      reportedId !== null
        ? await client.query('SELECT * FROM charging_sessions WHERE id = $1 AND port_id = $2 FOR UPDATE', [
            reportedId,
            port.id,
          ])
        : await client.query(
            'SELECT * FROM charging_sessions WHERE port_id = $1 AND ended_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE',
            [port.id],
          );
    const session = sessionRows[0] ?? null;

    // Bản tin status kèm sessionId là bằng chứng mạch đã nhận lệnh (ack QoS 0 có thể mất)
    if (reportedId !== null && session) {
      await client.query(
        `UPDATE device_commands SET status = 'accepted', acked_at = $2
         WHERE session_id = $1 AND status = 'pending' AND action = 'start'`,
        [session.id, now],
      );
      // Lúc chờ cắm súng mạch vẫn gửi heartbeat idle/plugged kèm sessionId: chưa có stopReason thì
      // chưa phải mạch đã thực hiện stop, để lệnh stop hết hạn và xử lý tiếp
      const stopDone =
        ['finished', 'fault'].includes(payload.status) ||
        (['idle', 'plugged'].includes(payload.status) && has(payload.stopReason));
      if (stopDone) {
        await client.query(
          `UPDATE device_commands SET status = 'accepted', acked_at = $2
           WHERE session_id = $1 AND status = 'pending' AND action = 'stop'`,
          [session.id, now],
        );
      }
    }

    await processMessage(client, port, payload, session, prevSeenAt, now, events);
    return port;
  });

  if (!result) {
    logger.warn({ stationId: payload.stationId, portNumber: payload.portId }, 'MQTT: không tìm thấy cổng, bỏ qua');
    return { ignored: 'unknown_port' };
  }

  deviceCommands.dispatch(events.commands);
  notify.portUpdated({
    stationCode: result.station_code,
    portId: result.id,
    status: payload.status,
    serviceStatus: result.service_status,
    powerKw: payload.powerKw,
    online: true,
    recordedAt: now,
  });
  const sessions = [...events.sessions.values()];
  for (const session of sessions) notify.sessionUpdated(toChargingSession(session));
  for (const wallet of events.wallets) notify.walletUpdated(wallet);
  for (const alert of events.alerts) notify.alert({ ...alert, stationCode: result.station_code });
  for (const closed of events.closedHolds) announceHoldClosed(closed);
  for (const id of events.otherHoldIds) await releaseOtherHold(id);

  return { portId: result.id, sessionIds: sessions.map((s) => s.id), commands: events.commands };
};

module.exports = { handleMessage, isPlausibleIncrease, mapStopReason };
