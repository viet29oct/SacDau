import { useEffect, useRef, useState } from 'react';
import '../../styles/date-input.css';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const STEP = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const DAY_MS = 86400000;

// Ngày luôn là chuỗi YYYY-MM-DD, tính theo UTC để không lệch ngày theo múi giờ của máy
const toDate = (day) => new Date(`${day}T00:00:00Z`);
const toDay = (date) => date.toISOString().slice(0, 10);
const addDays = (day, n) => toDay(new Date(toDate(day).getTime() + n * DAY_MS));
const todayVn = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

// 31/01 lùi hay tiến một tháng thì về ngày cuối của tháng ngắn hơn
function addMonths(day, n) {
  const d = toDate(day);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0));
  return toDay(new Date(Math.min(last, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()))));
}

// Sáu tuần chứa tháng của day, bắt đầu từ thứ Hai, để khung không đổi chiều cao khi sang tháng
function monthGrid(day) {
  const first = `${day.slice(0, 7)}-01`;
  const start = addDays(first, -((toDate(first).getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

const label = (day) => `${Number(day.slice(8))} tháng ${Number(day.slice(5, 7))}, ${day.slice(0, 4)}`;

// Ô nhập ngày: gõ như ô ngày thường, nút bên phải mở lịch của trang. Trình duyệt không hỗ trợ và máy
// cảm ứng thì ẩn nút này, dùng lịch có sẵn (date-input.css).
export default function DateInput({ id, label: text, value, onChange, required }) {
  const [focused, setFocused] = useState(null); // ngày đang đứng trong lịch, null là lịch đóng
  const panelRef = useRef(null);
  const panelId = `${id}-calendar`;

  useEffect(() => {
    // Đang bấm nút đổi tháng thì để focus ở nút, bấm tiếp được
    if (!focused || document.activeElement?.classList.contains('calendar__nav')) return;
    panelRef.current?.querySelector(`[data-day="${focused}"]`)?.focus();
  }, [focused]);

  function pick(day) {
    onChange(day);
    panelRef.current?.hidePopover();
  }

  function onKeyDown(e) {
    // Esc chỉ đóng lịch, không đóng luôn khung bộ lọc bên ngoài
    if (e.key === 'Escape') e.stopPropagation();
    if (!e.target.dataset.day) return;
    let next = null;
    if (STEP[e.key]) next = addDays(focused, STEP[e.key]);
    else if (e.key === 'PageUp') next = addMonths(focused, -1);
    else if (e.key === 'PageDown') next = addMonths(focused, 1);
    if (!next) return;
    e.preventDefault();
    setFocused(next);
  }

  const today = todayVn();
  return (
    <div className="field">
      <label htmlFor={id} className="field__label">
        {text}
      </label>
      <div className="date-input">
        <input
          id={id}
          name={id}
          type="date"
          className="field__input"
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button type="button" className="date-input__btn" aria-label={`Mở lịch: ${text}`} popoverTarget={panelId}>
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
            <rect x="2.8" y="4" width="14.4" height="13" rx="3" />
            <path d="M2.8 8.2h14.4M6.6 2.4v3M13.4 2.4v3" />
          </svg>
        </button>
        <div
          ref={panelRef}
          id={panelId}
          popover="auto"
          className="calendar"
          role="dialog"
          aria-label={text}
          onKeyDown={onKeyDown}
          onToggle={(e) => setFocused(e.newState === 'open' ? value || today : null)}
        >
          {focused && (
            <>
              <div className="calendar__head">
                <button type="button" className="calendar__nav" aria-label="Tháng trước" onClick={() => setFocused(addMonths(focused, -1))}>
                  ‹
                </button>
                <p className="calendar__title" aria-live="polite">
                  Tháng {Number(focused.slice(5, 7))}, {focused.slice(0, 4)}
                </p>
                <button type="button" className="calendar__nav" aria-label="Tháng sau" onClick={() => setFocused(addMonths(focused, 1))}>
                  ›
                </button>
              </div>
              <div className="calendar__grid">
                {WEEKDAYS.map((d) => (
                  <span key={d} className="calendar__weekday" aria-hidden="true">
                    {d}
                  </span>
                ))}
                {monthGrid(focused).map((day) => (
                  <button
                    key={day}
                    type="button"
                    data-day={day}
                    className={`calendar__day${day.slice(0, 7) === focused.slice(0, 7) ? '' : ' calendar__day--out'}`}
                    aria-label={label(day)}
                    aria-pressed={day === value}
                    aria-current={day === today ? 'date' : undefined}
                    tabIndex={day === focused ? 0 : -1}
                    onClick={() => pick(day)}
                  >
                    {Number(day.slice(8))}
                  </button>
                ))}
              </div>
              <div className="calendar__foot">
                {!required && (
                  <button type="button" className="btn btn--sm" onClick={() => pick('')}>
                    Xoá
                  </button>
                )}
                <button type="button" className="btn btn--sm" onClick={() => pick(today)}>
                  Hôm nay
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
