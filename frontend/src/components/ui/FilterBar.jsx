import { useRef, useState } from 'react';
import { NO_FILTER } from '../../utils/sessionFilter';
import Button from './Button';
import DateInput from './DateInput';
import '../../styles/filter.css';

// Ô tìm kiếm và nút "Bộ lọc" đứng trên một danh sách phiên. Gõ tìm là lọc ngay, còn các ô trong
// bộ lọc chỉ có tác dụng khi bấm "Áp dụng". fields: xem utils/sessionFilter.js
export default function FilterBar({ id, search, onSearch, placeholder, fields, filter, onApply }) {
  const [draft, setDraft] = useState(null); // null là menu đang đóng
  const [error, setError] = useState('');
  const buttonRef = useRef(null);
  const active = Object.values(filter).filter(Boolean).length;
  const panelId = `${id}-panel`;

  function close() {
    setDraft(null);
    setError('');
    buttonRef.current?.focus();
  }

  function submit(e) {
    e.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setError('Ngày bắt đầu phải trước ngày kết thúc.');
      return;
    }
    onApply(draft);
    close();
  }

  return (
    <div className="filter-bar">
      <div className="filter-bar__row">
        <input
          id={`${id}-search`}
          type="search"
          aria-label={placeholder}
          placeholder={placeholder}
          className="field__input filter-bar__search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
        <button
          ref={buttonRef}
          type="button"
          className="btn filter-bar__btn"
          aria-expanded={draft !== null}
          aria-controls={draft ? panelId : undefined}
          onClick={() => (draft ? close() : setDraft(filter))}
        >
          Bộ lọc{active > 0 && ` (${active})`}
          <span aria-hidden="true">▾</span>
        </button>
      </div>
      {draft && (
        <form
          id={panelId}
          className="filter-panel"
          aria-label="Bộ lọc"
          noValidate
          onSubmit={submit}
          // Esc trong danh sách xổ xuống chỉ đóng danh sách đó
          onKeyDown={(e) => e.key === 'Escape' && !e.target.closest('select') && close()}
        >
          <div className="filter-panel__fields">
            {fields.map((f) => (
              <div key={f.name} className="field">
                <label htmlFor={`${id}-${f.name}`} className="field__label">
                  {f.label}
                </label>
                <select
                  id={`${id}-${f.name}`}
                  className="field__input"
                  value={draft[f.name] ?? ''}
                  onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })}
                >
                  <option value="">Tất cả</option>
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            <DateInput id={`${id}-from`} label="Từ ngày" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} />
            <DateInput id={`${id}-to`} label="Đến ngày" value={draft.to} onChange={(to) => setDraft({ ...draft, to })} />
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="filter-panel__actions">
            <Button
              variant="secondary"
              className="btn--sm"
              onClick={() => {
                onApply(NO_FILTER);
                close();
              }}
            >
              Xoá lọc
            </Button>
            <Button type="submit" className="btn--sm">
              Áp dụng
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
