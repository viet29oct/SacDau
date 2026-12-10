import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { rememberPayment } from '../../utils/lastPayment';
import { portState } from '../../utils/portState';
import {
  DEFAULT_CLOSE_HOUR,
  DEFAULT_OPEN_HOUR,
  DURATION_STEP_MIN,
  MIN_DURATION_MIN,
  buildDays,
  formatClock,
  formatDuration,
  formatVnd,
  getMaxDuration,
  mapBookingError,
  vnLocalToDate,
} from './bookingSlots';

const pad = (n) => String(n).padStart(2, '0');
const DIAL_SIZE = 176;
const DIAL_CENTER = DIAL_SIZE / 2;
const DIAL_RADIUS = 66;

function dialPosition(pos12) {
  const angleDeg = pos12 * 30;
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: DIAL_CENTER + DIAL_RADIUS * Math.cos(rad),
    y: DIAL_CENTER + DIAL_RADIUS * Math.sin(rad),
    angleDeg,
  };
}

const MINUTE_MARKS = [
  { minute: 0, pos12: 0 },
  { minute: 15, pos12: 3 },
  { minute: 30, pos12: 6 },
  { minute: 45, pos12: 9 },
];

export default function BookingForm({ port, stationName, config, unpaidSession = null, onChangePort = null }) {
  const openHour = config?.serviceOpenHour ?? DEFAULT_OPEN_HOUR;
  const closeHour = config?.serviceCloseHour ?? DEFAULT_CLOSE_HOUR;
  const deposit = config?.bookingDepositVnd ?? 20000;

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  const days = useMemo(() => buildDays(now, openHour, closeHour), [now, openHour, closeHour]);
  const firstAvailableDay = useMemo(() => days.find((d) => d.slots.length > 0) ?? days[0], [days]);

  // Từng màn riêng: 'day' -> 'time' -> 'duration' -> 'review', có nút quay lại
  const [stage, setStageRaw] = useState('day');
  const [dir, setDir] = useState('fwd');
  const ORDER = ['day', 'time', 'duration', 'review'];
  function go(next) {
    setDir(ORDER.indexOf(next) < ORDER.indexOf(stage) ? 'back' : 'fwd');
    setStageRaw(next);
  }
  const setStage = go;
  function goBack() {
    const i = ORDER.indexOf(stage);
    if (i > 0) go(ORDER[i - 1]);
  }
  const [dayKey, setDayKey] = useState(() => firstAvailableDay?.key ?? '');
  const activeDay = useMemo(
    () => days.find((d) => d.key === dayKey && d.slots.length > 0) ?? firstAvailableDay,
    [days, dayKey, firstAvailableDay],
  );

  const [startMinutes, setStartMinutes] = useState(() => firstAvailableDay?.slots[0] ?? null);
  const [dialMode, setDialMode] = useState('hour'); // 'hour' | 'minute'
  const [dragging, setDragging] = useState(false);
  const timelineRef = useRef(null);
  const dragRef = useRef({ active: false, startX: 0, startScrollLeft: 0, dragged: false });
  const suppressClickRef = useRef(false);

  // Giữ giờ bắt đầu hợp lệ khi đổi ngày hoặc thời gian thực trôi qua
  const effectiveStart = useMemo(() => {
    if (!activeDay || activeDay.slots.length === 0) return null;
    if (startMinutes !== null && activeDay.slots.includes(startMinutes)) return startMinutes;
    return activeDay.slots[0];
  }, [activeDay, startMinutes]);

  const activeHour = effectiveStart !== null ? Math.floor(effectiveStart / 60) : openHour;
  const activeMinute = effectiveStart !== null ? effectiveStart % 60 : 0;
  const half = activeHour < 12 ? 'am' : 'pm';

  const amSlots = useMemo(() => (activeDay?.slots ?? []).filter((m) => m < 720), [activeDay]);
  const pmSlots = useMemo(() => (activeDay?.slots ?? []).filter((m) => m >= 720), [activeDay]);

  const slotIndex = activeDay?.slots.indexOf(effectiveStart) ?? -1;
  const canStepBack = slotIndex > 0;
  const canStepNext = slotIndex >= 0 && slotIndex < (activeDay?.slots.length ?? 0) - 1;

  const maxDuration = useMemo(
    () => getMaxDuration(effectiveStart, closeHour),
    [effectiveStart, closeHour],
  );

  const [durationMin, setDurationMin] = useState(60);
  const effectiveDuration = useMemo(() => {
    if (!maxDuration) return 0;
    return Math.min(maxDuration, Math.max(MIN_DURATION_MIN, durationMin));
  }, [maxDuration, durationMin]);

  const [errorState, setErrorState] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  function scrollTimeline(dir) {
    const el = timelineRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(180, el.clientWidth * 0.72), behavior: 'smooth' });
  }

  function handleTimelinePointerDown(e) {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = timelineRef.current;
    if (!el) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      dragged: false,
    };
  }

  function handleTimelinePointerMove(e) {
    const state = dragRef.current;
    const el = timelineRef.current;
    if (!state.active || !el) return;
    const dx = e.clientX - state.startX;
    if (!state.dragged && Math.abs(dx) > 5) {
      state.dragged = true;
      setDragging(true);
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {
        /* bỏ qua nếu sự kiện tổng hợp không có pointerId hoạt động */
      }
    }
    if (state.dragged) {
      el.scrollLeft = state.startScrollLeft - dx;
    }
  }

  function handleTimelinePointerEnd(e) {
    const state = dragRef.current;
    if (!state.active) return;
    const el = timelineRef.current;
    if (state.dragged) {
      suppressClickRef.current = true;
      requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
      try {
        if (el?.hasPointerCapture?.(e.pointerId)) {
          el.releasePointerCapture(e.pointerId);
        }
      } catch {
        /* bỏ qua */
      }
    }
    state.active = false;
    state.dragged = false;
    setDragging(false);
  }

  function handleTimelineClickCapture(e) {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function handleTimelineWheel(e) {
    const el = timelineRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  }

  function handleDayChange(nextDay, e) {
    setDayKey(nextDay.key);
    setErrorState(null);
    const nextStart =
      effectiveStart !== null && nextDay.slots.includes(effectiveStart)
        ? effectiveStart
        : nextDay.slots[0] ?? null;
    setStartMinutes(nextStart);
    setDialMode('hour');
    e?.currentTarget?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    // Chọn ngày xong vẫn ở màn Ngày; người dùng bấm "Tiếp" để sang chọn giờ
  }

  function handleHalfChange(nextHalf) {
    const targetSlots = nextHalf === 'am' ? amSlots : pmSlots;
    if (targetSlots.length === 0) return;
    setErrorState(null);
    if (!targetSlots.includes(effectiveStart)) {
      setStartMinutes(targetSlots[0]);
    }
    setDialMode('hour');
  }

  function handleSelectHour(hour) {
    if (!activeDay) return;
    setErrorState(null);
    const preferred = hour * 60 + activeMinute;
    const hourSlots = activeDay.slots.filter((m) => Math.floor(m / 60) === hour);
    if (hourSlots.length === 0) return;
    const nextStart = hourSlots.includes(preferred) ? preferred : hourSlots[0];
    setStartMinutes(nextStart);
    setDialMode('minute');
  }

  function handleSelectMinute(minute) {
    if (!activeDay) return;
    const nextStart = activeHour * 60 + minute;
    if (!activeDay.slots.includes(nextStart)) return;
    setErrorState(null);
    setStartMinutes(nextStart);
    setStage('duration');
  }

  function stepStart(delta) {
    if (!activeDay || slotIndex < 0) return;
    const next = activeDay.slots[slotIndex + delta];
    if (next !== undefined) {
      setErrorState(null);
      setStartMinutes(next);
    }
  }

  function stepDuration(delta) {
    if (!maxDuration) return;
    setErrorState(null);
    setDurationMin((prev) => {
      const base = Math.min(maxDuration, Math.max(MIN_DURATION_MIN, prev));
      return Math.min(maxDuration, Math.max(MIN_DURATION_MIN, base + delta));
    });
  }

  // Xây dựng 12 vị trí trên mặt đồng hồ cho chế độ giờ hoặc phút
  const dialItems = useMemo(() => {
    const validSet = new Set(activeDay?.slots ?? []);
    if (dialMode === 'hour') {
      return Array.from({ length: 12 }, (_, pos12) => {
        const hour = half === 'am' ? (pos12 === 0 ? 12 : pos12) : pos12 === 0 ? 12 : pos12 + 12;
        const inWindow =
          half === 'am'
            ? hour >= openHour && hour < 12
            : hour >= 12 && hour < closeHour;
        const hasSlot = inWindow && [...validSet].some((m) => Math.floor(m / 60) === hour);
        return {
          pos12,
          value: hour,
          label: pad(hour),
          inWindow,
          enabled: hasSlot,
          selected: inWindow && activeHour === hour,
          ...dialPosition(pos12),
        };
      });
    }

    return Array.from({ length: 12 }, (_, pos12) => {
      const mark = MINUTE_MARKS.find((m) => m.pos12 === pos12);
      if (!mark) {
        return { pos12, inWindow: false, enabled: false, selected: false, ...dialPosition(pos12) };
      }
      const candidate = activeHour * 60 + mark.minute;
      return {
        pos12,
        value: mark.minute,
        label: pad(mark.minute),
        inWindow: true,
        enabled: validSet.has(candidate),
        selected: activeMinute === mark.minute,
        ...dialPosition(pos12),
      };
    });
  }, [activeDay, dialMode, half, openHour, closeHour, activeHour, activeMinute]);

  const activePos12 =
    dialMode === 'hour' ? activeHour % 12 : Math.round(activeMinute / 5) % 12;
  const handAngle = activePos12 * 30;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!activeDay || effectiveStart === null || !effectiveDuration) return;
    setErrorState(null);
    setSubmitting(true);

    const startDate = vnLocalToDate(activeDay.year, activeDay.month, activeDay.day, effectiveStart);
    const endDate = new Date(startDate.getTime() + effectiveDuration * 60 * 1000);

    try {
      const data = await api.post('/bookings', {
        portId: port.id,
        startTime: startDate.toISOString(),
        endTime: endDate.toISOString(),
      });
      window.location.assign(data.paymentUrl);
    } catch (err) {
      setErrorState(mapBookingError(err));
      setSubmitting(false);
    }
  }

  const pState = portState(port);
  const endMinutes = effectiveStart !== null && effectiveDuration ? effectiveStart + effectiveDuration : null;
  const shownError = errorState;

  // Còn nợ thì chặn ngay từ đầu: trả nợ tại chỗ rồi mới đặt (backend cũng chặn bằng UNPAID_SESSION_EXISTS)
  const [payState, setPayState] = useState({ busy: false, error: '' });
  async function payDebt() {
    setPayState({ busy: true, error: '' });
    try {
      const { paymentId, paymentUrl } = await api.post('/payments', { chargingSessionId: unpaidSession.id });
      rememberPayment({ paymentId, purpose: 'session', sessionId: unpaidSession.id });
      window.location.assign(paymentUrl);
    } catch (err) {
      setPayState({ busy: false, error: err.message ?? 'Chưa mở được VNPay, thử lại sau ít phút.' });
    }
  }

  const STEPS = [
    { key: 'day', label: 'Ngày' },
    { key: 'time', label: 'Giờ' },
    { key: 'duration', label: 'Bao lâu' },
    { key: 'review', label: 'Xác nhận' },
  ];
  const stepIdx = STEPS.findIndex((x) => x.key === stage);

  if (unpaidSession) {
    return (
      <div className="st-debt keep-motion" role="alert">
        <span className="st-debt__mark keep-motion" aria-hidden="true">!</span>
        <h3 className="st-wiz__q">Trả nợ trước khi đặt chỗ mới</h3>
        <p className="st-debt__lead">
          Phiên sạc trước của bạn còn <b className="num">{formatVnd(unpaidSession.amountDue)}</b> chưa thanh toán. Trả xong là
          đặt được ngay.
        </p>
        {payState.error && <p className="st-alert st-alert--error">{payState.error}</p>}
        <button
          type="button"
          className="btn btn--primary st-submit keep-motion"
          disabled={payState.busy}
          aria-busy={payState.busy || undefined}
          onClick={payDebt}
        >
          {payState.busy ? 'Đang mở VNPay…' : `Trả ${formatVnd(unpaidSession.amountDue)} qua VNPay`}
        </button>
        <div className="st-debt__alt">
          {onChangePort && (
            <button type="button" className="st-wiz__back keep-motion" onClick={onChangePort}>
              ‹ Đổi cổng
            </button>
          )}
          <Link to="/driver-dashboard" className="st-debt__link">
            Xem chi tiết phiên
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="st-book st-wiz" aria-label={`Đặt chỗ cổng ${port.portNumber}`}>
      <div className="st-wiz__top">
        <button
          type="button"
          className="st-wiz__back keep-motion"
          onClick={stepIdx === 0 ? onChangePort : goBack}
          disabled={stepIdx === 0 && !onChangePort}
          aria-label={stepIdx > 0 ? `Quay lại bước ${STEPS[stepIdx - 1].label}` : 'Đổi cổng sạc'}
        >
          {stepIdx === 0 ? '‹ Đổi cổng' : '‹ Quay lại'}
        </button>
        <ol className="st-wiz__steps" aria-label="Các bước đặt chỗ">
          {STEPS.map((x, i) => (
            <li
              key={x.key}
              className={`st-wiz__seg${i < stepIdx ? ' is-done' : ''}${i === stepIdx ? ' is-on' : ''}`}
              aria-current={i === stepIdx ? 'step' : undefined}
            >
              <span>{x.label}</span>
            </li>
          ))}
        </ol>
      </div>

      <section key={stage} className={`st-wiz__pane st-wiz__pane--${dir} keep-motion`} aria-live="polite">
        {stage === 'day' && (
          <>
            <h3 className="st-wiz__q">Bạn muốn sạc ngày nào?</h3>
            {pState.tone === 'busy' && (
              <p className="st-note st-note--busy">Cổng đang có xe sạc — bạn vẫn đặt được cho khung giờ sau.</p>
            )}
            <div className="st-timeline-bar">
              <span className="st-field__hint">Hiển thị 4 ngày, vuốt sang để xem thêm</span>
              <div className="st-timeline-arrows">
                <button
                  type="button"
                  className="st-tl-arrow keep-motion"
                  aria-label="Xem ngày trước"
                  onClick={() => scrollTimeline(-1)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="st-tl-arrow keep-motion"
                  aria-label="Xem ngày tiếp theo"
                  onClick={() => scrollTimeline(1)}
                >
                  ›
                </button>
              </div>
            </div>

            <div
              ref={timelineRef}
              className={`st-timeline${dragging ? ' is-dragging' : ''}`}
              role="group"
              aria-label="Mốc ngày sạc trong 7 ngày tới"
              onPointerDown={handleTimelinePointerDown}
              onPointerMove={handleTimelinePointerMove}
              onPointerUp={handleTimelinePointerEnd}
              onPointerCancel={handleTimelinePointerEnd}
              onClickCapture={handleTimelineClickCapture}
              onWheel={handleTimelineWheel}
            >
              <div className="st-tl-rail">
                <div className="st-tl-track" aria-hidden="true" />
                {days.map((d) => {
                  const disabled = d.slots.length === 0;
                  const selected = activeDay?.key === d.key;
                  return (
                    <button
                      key={d.key}
                      type="button"
                      className={`st-tl-node keep-motion${selected ? ' is-on' : ''}`}
                      disabled={disabled}
                      aria-pressed={selected}
                      aria-label={`${d.summaryLabel}${disabled ? ', hết giờ hôm nay' : ''}`}
                      onClick={(e) => handleDayChange(d, e)}
                    >
                      <span className="st-tl-dot keep-motion" aria-hidden="true" />
                      <span className="st-tl-title">{d.shortTitle}</span>
                      <span className="st-tl-date num">{d.shortDate}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              className="st-stage__next keep-motion"
              disabled={!activeDay || activeDay.slots.length === 0}
              onClick={() => go('time')}
            >
              Tiếp: chọn giờ →
            </button>
          </>
        )}

        {stage === 'time' && (
          <>
            <h3 className="st-wiz__q">Mấy giờ bạn tới? <small>{activeDay?.summaryLabel}</small></h3>
            <div className="st-field__head">
              <span className="st-field__hint">
                {dialMode === 'hour' ? 'Chạm giờ trên mặt đồng hồ' : 'Chạm phút (00 · 15 · 30 · 45)'}
              </span>
              <div className="st-periods" role="group" aria-label="Chọn buổi">
                <button
                  type="button"
                  className={`st-period keep-motion${half === 'am' ? ' is-on' : ''}`}
                  disabled={amSlots.length === 0}
                  aria-pressed={half === 'am'}
                  onClick={() => handleHalfChange('am')}
                >
                  Sáng
                </button>
                <button
                  type="button"
                  className={`st-period keep-motion${half === 'pm' ? ' is-on' : ''}`}
                  disabled={pmSlots.length === 0}
                  aria-pressed={half === 'pm'}
                  onClick={() => handleHalfChange('pm')}
                >
                  Chiều · Tối
                </button>
              </div>
            </div>

            {effectiveStart !== null ? (
              <div className="st-clock">
                <div className="st-clock__bar">
                  <div className="st-clock__readout" role="group" aria-label="Chỉnh giờ hoặc phút trên đồng hồ">
                    <button
                      type="button"
                      className={`st-clock__seg num keep-motion${dialMode === 'hour' ? ' is-on' : ''}`}
                      aria-pressed={dialMode === 'hour'}
                      aria-label={`Chọn giờ, hiện tại ${pad(activeHour)} giờ`}
                      onClick={() => setDialMode('hour')}
                    >
                      {pad(activeHour)}
                    </button>
                    <span className="st-clock__colon" aria-hidden="true">:</span>
                    <button
                      type="button"
                      className={`st-clock__seg num keep-motion${dialMode === 'minute' ? ' is-on' : ''}`}
                      aria-pressed={dialMode === 'minute'}
                      aria-label={`Chọn phút, hiện tại ${pad(activeMinute)} phút`}
                      onClick={() => setDialMode('minute')}
                    >
                      {pad(activeMinute)}
                    </button>
                  </div>

                  <div className="st-clock__nudge">
                    <button
                      type="button"
                      className="st-nudge-btn keep-motion"
                      disabled={!canStepBack}
                      aria-label="Lùi 15 phút"
                      onClick={() => stepStart(-1)}
                    >
                      −15p
                    </button>
                    <button
                      type="button"
                      className="st-nudge-btn keep-motion"
                      disabled={!canStepNext}
                      aria-label="Tăng 15 phút"
                      onClick={() => stepStart(1)}
                    >
                      +15p
                    </button>
                  </div>
                </div>

                <div
                  className="st-dial"
                  role="group"
                  aria-label={dialMode === 'hour' ? 'Mặt đồng hồ chọn giờ' : 'Mặt đồng hồ chọn phút'}
                >
                  <svg
                    className="st-dial__svg"
                    viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
                    aria-hidden="true"
                  >
                    <g
                      className="st-dial__hand keep-motion"
                      style={{
                        transform: `rotate(${handAngle}deg)`,
                        transformOrigin: `${DIAL_CENTER}px ${DIAL_CENTER}px`,
                      }}
                    >
                      <line
                        x1={DIAL_CENTER}
                        y1={DIAL_CENTER}
                        x2={DIAL_CENTER}
                        y2={DIAL_CENTER - DIAL_RADIUS + 18}
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                      <circle cx={DIAL_CENTER} cy={DIAL_CENTER} r="4.5" fill="currentColor" />
                    </g>
                  </svg>

                  {dialItems.map((item) =>
                    item.inWindow ? (
                      <button
                        key={`${dialMode}-${item.pos12}`}
                        type="button"
                        disabled={!item.enabled}
                        aria-pressed={item.selected}
                        className={`st-dial__num num keep-motion${item.selected ? ' is-on' : ''}`}
                        style={{ left: `${item.x}px`, top: `${item.y}px` }}
                        onClick={() =>
                          dialMode === 'hour'
                            ? handleSelectHour(item.value)
                            : handleSelectMinute(item.value)
                        }
                      >
                        {item.label}
                      </button>
                    ) : (
                      <span
                        key={`${dialMode}-dot-${item.pos12}`}
                        className="st-dial__tick"
                        style={{ left: `${item.x}px`, top: `${item.y}px` }}
                        aria-hidden="true"
                      />
                    ),
                  )}
                </div>

              </div>
            ) : (
              <p className="st-note">Hôm nay đã hết giờ phục vụ, hãy chọn ngày khác.</p>
            )}
            {effectiveStart !== null && (
              <button type="button" className="st-stage__next keep-motion" onClick={() => go('duration')}>
                Tiếp: chọn thời lượng →
              </button>
            )}
          </>
        )}

        {stage === 'duration' && (
          <>
            <h3 className="st-wiz__q">Sạc trong bao lâu? <small>từ {effectiveStart !== null ? formatClock(effectiveStart) : '—'}</small></h3>
            <div className="st-field__head">
              <span className="st-field__hint">Tăng giảm từng 30 phút</span>
              {maxDuration > 0 && (
                <span className="st-field__hint num">Tối đa {formatDuration(maxDuration)}</span>
              )}
            </div>

            <div className="st-stepper" role="group" aria-label="Điều chỉnh thời lượng sạc">
              <button
                type="button"
                className="st-stepper__btn keep-motion"
                disabled={effectiveDuration <= MIN_DURATION_MIN}
                aria-label="Giảm 30 phút"
                onClick={() => stepDuration(-DURATION_STEP_MIN)}
              >
                −
              </button>

              <div className="st-stepper__val">
                <strong className="num">{formatDuration(effectiveDuration)}</strong>
                {endMinutes !== null && (
                  <span className="num">kết thúc lúc {formatClock(endMinutes)}</span>
                )}
              </div>

              <button
                type="button"
                className="st-stepper__btn keep-motion"
                disabled={effectiveDuration >= maxDuration}
                aria-label="Tăng 30 phút"
                onClick={() => stepDuration(DURATION_STEP_MIN)}
              >
                +
              </button>
            </div>
            <button
              type="button"
              className="st-stage__next keep-motion"
              disabled={!effectiveDuration}
              onClick={() => go('review')}
            >
              Tiếp: xem lại →
            </button>
          </>
        )}

        {stage === 'review' && activeDay && effectiveStart !== null && endMinutes !== null && (
          <>
            <h3 className="st-wiz__q">Kiểm tra rồi giữ chỗ</h3>
            <dl className="st-wiz__recap">
              <div>
                <dt>Ngày</dt>
                <dd className="num">{activeDay.shortTitle} · {activeDay.shortDate}</dd>
                <button type="button" className="st-wiz__edit" onClick={() => go('day')}>Sửa</button>
              </div>
              <div>
                <dt>Giờ</dt>
                <dd className="num">
                  {formatClock(effectiveStart)}–{formatClock(endMinutes)} <small>· {formatDuration(effectiveDuration)}</small>
                </dd>
                <button type="button" className="st-wiz__edit" onClick={() => go('time')}>Sửa</button>
              </div>
              <div className="st-wiz__deposit">
                <dt>Tiền cọc</dt>
                <dd className="num">{formatVnd(deposit)}</dd>
              </div>
            </dl>
            <p className="st-summary__hint">
              {stationName ? `${stationName} · Cổng ${port.portNumber}. ` : ''}Chỗ được giữ 5 phút để bạn trả cọc qua VNPay; cọc trừ vào tiền sạc.
            </p>

            {shownError && (
              <div className="st-alert st-alert--error" role="alert">
                <p>{shownError.message}</p>
                {shownError.showDebtLink && (
                  <Link to="/driver-dashboard" className="st-alert__link">
                    Về trang chủ để trả nợ
                  </Link>
                )}
              </div>
            )}

            <button
              type="submit"
              className="btn btn--primary st-submit keep-motion"
              disabled={submitting || !effectiveDuration}
              aria-busy={submitting || undefined}
            >
              {submitting ? 'Đang giữ chỗ…' : `Giữ chỗ và trả cọc ${formatVnd(deposit)}`}
            </button>
          </>
        )}
      </section>
    </form>
  );
}
