import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BAND_LABEL, END_REASON_LABEL, END_REASON_TEXT, OPEN_STATES, getMySessions } from '../api/charging';
import { useSocketEvent, useSocketResync } from '../api/socket';
import Mascot from '../components/mascot/Mascot';
import FilterBar from '../components/ui/FilterBar';
import { NO_FILTER, matchesFilter } from '../utils/sessionFilter';
import { plain } from '../utils/text';
import '../styles/history.css';

// Lịch sử phiên sạc bằng ví (luồng mới)

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const money = (n) => (n == null ? '—' : vnd(n));
const kwh3 = (n) => (n == null ? '—' : Number(n).toLocaleString('vi-VN', { minimumFractionDigits: 3, maximumFractionDigits: 3 }));

// Ngày giờ theo giờ Việt Nam dù máy đặt múi giờ khác
const vnFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const vnParts = (iso) => Object.fromEntries(vnFmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
const when = (iso) => {
  if (!iso) return '—';
  const p = vnParts(iso);
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
};
// "36 phút", "1 giờ 5 phút"
const duration = (from, to) => {
  if (!from || !to) return '—';
  const min = Math.max(0, Math.round((new Date(to) - new Date(from)) / 60000));
  const hours = Math.floor(min / 60);
  return [hours > 0 && `${hours} giờ`, (min % 60 > 0 || hours === 0) && `${min % 60} phút`].filter(Boolean).join(' ');
};
const placeOf = (s) => {
  if (!s.stationName && !s.portCode) return '—';
  return (
    <>
      {s.stationName}
      {s.stationName && s.portCode && ' · '}
      {s.portCode && <span className="hs-nowrap">{s.portCode}</span>}
    </>
  );
};

const FILTER_FIELDS = [
  {
    name: 'result',
    label: 'Trạng thái',
    options: [
      { value: 'done', label: 'Đã sạc', test: (s) => s.state === 'closed' },
      { value: 'idle', label: 'Có phí chiếm chỗ', test: (s) => Number(s.idleFee) > 0 },
      { value: 'cancelled', label: 'Đã huỷ, không trừ tiền', test: (s) => s.state === 'cancelled' },
    ],
  },
];
const searchText = (s) => plain([s.stationName, s.portCode, `#${s.id}`, END_REASON_LABEL[s.endReason]].filter(Boolean).join(' '));

function groupByMonth(list) {
  const groups = new Map();
  for (const s of list) {
    const p = s.startedAt ? vnParts(s.startedAt) : null;
    const key = p ? `${p.year}-${p.month}` : 'none';
    if (!groups.has(key)) groups.set(key, { key, month: p ? Number(p.month) : null, year: p?.year ?? null, items: [] });
    groups.get(key).items.push(s);
  }
  return [...groups.values()].sort((a, b) => b.key.localeCompare(a.key));
}

export default function SessionHistoryPage() {
  const [sessions, setSessions] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [openIds, setOpenIds] = useState({});
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(NO_FILTER);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setSessions(await getMySessions());
    } catch (err) {
      setLoadError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Tải lại ngầm: lỗi thì giữ danh sách đang có, không hiện lỗi
  useSocketResync(() => {
    getMySessions()
      .then((list) => {
        setSessions(list);
        setLoadError('');
      })
      .catch(() => {});
  });

  useSocketEvent('session:update', (s) => {
    setSessions((list) => (list ? [s, ...list.filter((x) => x.id !== s.id)] : list));
  });

  // Phiên đang diễn ra luôn hiện, tìm kiếm và bộ lọc chỉ áp vào phiên đã qua
  const { open, pastCount, groups } = useMemo(() => {
    const sorted = [...(sessions ?? [])].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
    const past = sorted.filter((s) => !OPEN_STATES.includes(s.state));
    const needle = plain(search.trim());
    return {
      open: sorted.filter((s) => OPEN_STATES.includes(s.state)),
      pastCount: past.length,
      groups: groupByMonth(past.filter((s) => searchText(s).includes(needle) && matchesFilter(s, filter, FILTER_FIELDS))),
    };
  }, [sessions, search, filter]);

  const toggle = (id) => setOpenIds((m) => ({ ...m, [id]: !m[id] }));

  if (loadError && !sessions) {
    return (
      <div className="hs">
        <section className="hs-error" role="alert">
          <Mascot pose="oops" size={96} flush />
          <p className="min-w-48 flex-1">{loadError}</p>
          <button type="button" className="btn btn--primary hs-cta" onClick={load}>Thử lại</button>
        </section>
      </div>
    );
  }

  if (!sessions) {
    return (
      <div className="hs" aria-busy="true">
        <p className="visually-hidden" role="status">Đang tải lịch sử…</p>
        <div className="hs-skel hs-skel--head keep-motion" />
        <div className="hs-skel hs-skel--card keep-motion" />
        <div className="hs-skel hs-skel--card keep-motion" />
      </div>
    );
  }

  return (
    <div className="hs">
      <header className="hs-head">
        <h1 className="hs-title">Lịch sử</h1>
      </header>

      {sessions.length === 0 ? (
        <div className="hs-empty">
          <Mascot size={128} flush />
          <p>Chưa có phiên sạc nào</p>
          <Link className="btn btn--primary hs-cta" to="/sac">Nhập mã cổng</Link>
        </div>
      ) : (
        <div className="hs-groups">
          {open.length > 0 && (
            <section className="hs-group">
              <div className="hs-group__head">
                <h2 className="hs-group__title">Đang diễn ra</h2>
              </div>
              <table className="hs-tbl">
                <tbody>
                  {open.map((s) => (
                    <tr key={s.id} className="hs-tr">
                      <td>
                        <span className="hs-row__station">{placeOf(s)}</span>
                        <span className="hs-tbl__sub">{when(s.startedAt)}</span>
                      </td>
                      <td className="hs-tbl__opt">{when(s.startedAt)}</td>
                      <td className="hs-tbl__opt hs-tbl__num">{kwh3(s.energyKwh)} kWh</td>
                      <td className="hs-tbl__st"><span className="hs-chip">Đang diễn ra</span></td>
                      <td className="hs-tbl__act">
                        <Link to={`/sac/${s.portCode}`} className="link">{s.portCode}</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {pastCount > 0 && (
            <FilterBar
              id="history"
              search={search}
              onSearch={setSearch}
              placeholder="Tìm tên trạm, mã cổng, mã phiên"
              fields={FILTER_FIELDS}
              filter={filter}
              onApply={setFilter}
            />
          )}

          {pastCount > 0 && groups.length === 0 && (
            <div className="hs-empty" role="status">
              <p>Không có phiên nào khớp.</p>
              <button
                type="button"
                className="btn hs-cta"
                onClick={() => {
                  setSearch('');
                  setFilter(NO_FILTER);
                }}
              >
                Xoá tìm kiếm và bộ lọc
              </button>
            </div>
          )}

          {groups.map((g) => (
            <section key={g.key} className="hs-group">
              <div className="hs-group__head">
                <h2 className="hs-group__title">{g.month ? `Tháng ${g.month}/${g.year}` : '—'}</h2>
              </div>
              <table className="hs-tbl">
                <thead>
                  <tr>
                    <th scope="col">Trạm</th>
                    <th scope="col" className="hs-tbl__opt">Ngày</th>
                    <th scope="col" className="hs-tbl__opt hs-tbl__num">Điện</th>
                    <th scope="col" className="hs-tbl__num">Tiền</th>
                    <th scope="col" className="hs-tbl__st">Trạng thái</th>
                    <th scope="col" className="hs-tbl__act"><span className="hs-sr">Thao tác</span></th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((s) => {
                    const isOpen = Boolean(openIds[s.id]);
                    const cancelled = s.state === 'cancelled';
                    const panelId = `hs-inv-${s.id}`;
                    const reasonText = END_REASON_TEXT[s.endReason] ?? '—';
                    return (
                      <Fragment key={s.id}>
                        <tr
                          className={`hs-tr hs-tr--pick${cancelled ? ' hs-tr--muted' : ''}${isOpen ? ' is-open' : ''}`}
                          onClick={() => toggle(s.id)}
                        >
                          <td>
                            <span className="hs-row__station">{placeOf(s)}</span>
                            <span className="hs-tbl__sub">{when(s.startedAt)} · {kwh3(s.energyKwh)} kWh</span>
                            {cancelled && <span className="hs-reason">{reasonText} · không trừ tiền</span>}
                          </td>
                          <td className="hs-tbl__opt">{when(s.startedAt)}</td>
                          <td className="hs-tbl__opt hs-tbl__num">{kwh3(s.energyKwh)} kWh</td>
                          <td className="hs-tbl__num">{cancelled ? 'Không trừ tiền' : <b>{money(s.cost)}</b>}</td>
                          <td className="hs-tbl__st">
                            <span className={`hs-tag ${cancelled ? 'hs-tag--cancelled' : 'hs-tag--done'}`}>{END_REASON_LABEL[s.endReason] ?? '—'}</span>
                            {Number(s.idleFee) > 0 && <span className="hs-tag hs-tag--debt">Phí chiếm chỗ</span>}
                          </td>
                          <td className="hs-tbl__act">
                            <button
                              type="button"
                              className="hs-tbl__toggle"
                              aria-expanded={isOpen}
                              aria-controls={isOpen ? panelId : undefined}
                              aria-label={`Phiên #${s.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggle(s.id);
                              }}
                            >
                              <span className="hs-row__chev keep-motion" aria-hidden="true">▾</span>
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="hs-tr-inv">
                            <td colSpan={6}>
                              <div id={panelId} className="hs-invoice keep-motion">
                                {!cancelled && (
                                  <>
                                    <dl className="hs-facts">
                                      <div><dt>Tổng tiền</dt><dd>{money(s.cost)}</dd></div>
                                      <div><dt>Điện đã sạc</dt><dd>{kwh3(s.energyKwh)} kWh</dd></div>
                                      <div><dt>Thời gian sạc</dt><dd>{duration(s.startedAt, s.finishedAt ?? s.endedAt)}</dd></div>
                                    </dl>
                                    <p className="hs-facts__note">
                                      {reasonText}
                                      {Number(s.idleFee) > 0 && ` · gồm ${vnd(s.idleFee)} phí chiếm chỗ (${s.idleMinutes ?? '—'} phút)`}
                                    </p>
                                  </>
                                )}
                                <details className="hs-more" open={cancelled || undefined}>
                                  <summary>Xem chi tiết</summary>
                                  <dl className="hs-det__rows">
                                    <div><dt>Mã phiên</dt><dd>#{s.id}</dd></div>
                                    <div><dt>Bắt đầu</dt><dd>{when(s.startedAt)}</dd></div>
                                    {!cancelled && (
                                      <>
                                        <div><dt>Dừng sạc</dt><dd>{when(s.finishedAt)}</dd></div>
                                        <div><dt>Rút súng</dt><dd>{when(s.endedAt)}</dd></div>
                                      </>
                                    )}
                                    <div><dt>Mức tiền đã chọn</dt><dd>{money(s.amountLimit)} (≈ {kwh3(s.maxEnergyKwh)} kWh)</dd></div>
                                    {!cancelled && (
                                      <>
                                        {s.energyBands.length < 2 && (
                                          <div><dt>Đơn giá</dt><dd>{s.unitPrice == null ? '—' : `${vnd(s.energyBands[0]?.pricePerKwh ?? s.unitPrice)}/kWh`}</dd></div>
                                        )}
                                        {s.energyBands.length > 1 && s.energyBands.map((b) => (
                                          <div key={b.band}><dt>Giờ {BAND_LABEL[b.band].toLowerCase()}</dt><dd>{kwh3(b.energyKwh)} kWh × {vnd(b.pricePerKwh)} = {vnd(b.cost)}</dd></div>
                                        ))}
                                        <div><dt>Tiền điện</dt><dd>{money(s.energyCost)}</dd></div>
                                        <div><dt>Phí chiếm chỗ</dt><dd>{money(s.idleFee)} ({s.idleMinutes ?? '—'} phút)</dd></div>
                                      </>
                                    )}
                                  </dl>
                                </details>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
