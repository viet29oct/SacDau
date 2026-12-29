import { useEffect, useRef, useState } from 'react';
import { plain } from '../../utils/text';
import ShowMore from '../ui/ShowMore';
import '../../styles/filter.css';

const PAGE = 10;

// Chọn trạm bằng cách gõ tìm. Thay cho <select>: hệ thống có hàng trăm trạm thì danh sách xổ ra không dò nổi
export default function StationPicker({ stations, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const current = stations.find((s) => s.id === value);
  const needle = plain(search.trim());
  const found = stations.filter((s) => plain([s.name, ...s.ports.map((p) => p.code ?? '')].join(' ')).includes(needle));

  function close(refocus = true) {
    setOpen(false);
    setSearch('');
    setLimit(PAGE);
    if (refocus) buttonRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (e) => {
      if (!rootRef.current?.contains(e.target)) close(false);
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [open]);

  function pick(station) {
    close();
    if (station.id !== value) onChange(station.id);
  }

  return (
    <div ref={rootRef} className="field picker" onKeyDown={(e) => open && e.key === 'Escape' && close()}>
      <span id="station-label" className="field__label">
        Trạm
      </span>
      <button
        ref={buttonRef}
        id="station"
        type="button"
        className="field__input picker__btn"
        aria-labelledby="station-label station"
        aria-expanded={open}
        aria-controls={open ? 'station-panel' : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="picker__name">{current?.name ?? 'Chọn trạm'}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div id="station-panel" className="picker__panel" role="group" aria-label="Đổi trạm">
          <input
            id="station-picker-search"
            type="search"
            autoFocus
            aria-label="Tìm trạm"
            placeholder="Tìm tên trạm, mã cổng"
            className="field__input"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(PAGE);
            }}
            onKeyDown={(e) => {
              // Bộ gõ tiếng Việt cũng dùng Enter để chốt chữ
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || !needle || !found[0]) return;
              // Không chặn thì cú Enter này bấm luôn vào nút vừa nhận focus, khung mở lại
              e.preventDefault();
              pick(found[0]);
            }}
          />
          {found.length === 0 ? (
            <p className="picker__empty">Không có trạm nào khớp &quot;{search.trim()}&quot;.</p>
          ) : (
            <ul className="picker__list">
              {found.slice(0, limit).map((s) => (
                <li key={s.id}>
                  <button type="button" className="picker__item" aria-current={s.id === value || undefined} onClick={() => pick(s)}>
                    {s.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ShowMore shown={Math.min(limit, found.length)} total={found.length} unit="trạm" onMore={() => setLimit(limit + PAGE)} />
        </div>
      )}
    </div>
  );
}
