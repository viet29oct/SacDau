import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../api/client';
import {
  BAND_LABEL,
  PRICE_BANDS,
  bandHoursText,
  getConfig,
  getPriceTiers,
  pricesForPower,
  savePriceTiers,
  updatePortPower,
} from '../api/charging';
import Button from '../components/ui/Button';
import FoldButton from '../components/ui/FoldButton';
import Input from '../components/ui/Input';
import ShowMore from '../components/ui/ShowMore';
import { plain } from '../utils/text';
import '../styles/ops.css';

const DEFAULT_PORT_KW = '22';
const DEFAULT_SHARE = '18';
// "Thấp điểm 3.200 · Bình thường 4.200 · Cao điểm 6.200 đ/kWh", tên khung và giá luôn cùng dòng
const pricesText = (prices) =>
  prices ? `${PRICE_BANDS.map((b) => `${BAND_LABEL[b]} ${Number(prices[b]).toLocaleString('vi-VN')}`.replaceAll(' ', '\u00a0')).join(' · ')} đ/kWh` : '—';
const mapPrices = (prices, fn) => Object.fromEntries(PRICE_BANDS.map((b) => [b, fn(prices[b])]));
const MAX_PORTS = 10;
const STATIONS_SHOWN = 10;
// Màn hẹp: bảng giá và form xếp trên danh sách nên gập sẵn, để mở trang là thấy danh sách. Khớp với 64rem trong ops.css
const isNarrow = () => window.matchMedia('(max-width: 64rem)').matches;
// "2 cổng · 22–60 kW"
const portsText = (ports) => {
  if (ports.length === 0) return 'Chưa có cổng';
  const kw = ports.map((p) => p.maxPowerKw);
  const [min, max] = [Math.min(...kw), Math.max(...kw)];
  return `${ports.length} cổng · ${min === max ? min : `${min}–${max}`}\u00a0kW`;
};

// Ảnh QR trỏ tới trang sạc của cổng; tạo trong trình duyệt, không gọi dịch vụ ngoài
function PortQr({ url, code }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(url, { width: 320, margin: 1, errorCorrectionLevel: 'M' })
      .then((data) => alive && setSrc(data))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [url]);
  return (
    <div className="ops-print__qr">
      {src ? <img src={src} alt={`Mã QR cổng ${code}`} width={160} height={160} /> : 'QR'}
    </div>
  );
}
const EMPTY_FORM = { name: '', code: '', lat: '', lng: '', partnerShare: DEFAULT_SHARE, ports: [DEFAULT_PORT_KW] };

// Form tạo và sửa dùng chung; sửa thì không đổi được mã trạm và cổng (contracts.md mục 4)
const toBody = (form, { create }) => {
  const body = {
    name: form.name.trim(),
    lat: Number(form.lat),
    lng: Number(form.lng),
    partnerSharePercent: Number(form.partnerShare),
  };
  if (create) {
    body.code = form.code.trim();
    body.ports = form.ports.map((kw) => ({ maxPowerKw: Number(kw) }));
  }
  return body;
};

export default function AdminStationsPage() {
  const [stations, setStations] = useState(null);
  const [owners, setOwners] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [note, setNote] = useState(null); // { stationId, tone: 'ok' | 'err', text }, hiện trong chi tiết của trạm đó
  const [formOpen, setFormOpen] = useState(() => !isNarrow());
  const [tiersOpen, setTiersOpen] = useState(() => !isNarrow());
  const [jumpTo, setJumpTo] = useState(null); // { id, block }
  const [tiers, setTiers] = useState(null);
  const [tierLoadError, setTierLoadError] = useState('');
  const [bandHours, setBandHours] = useState('');
  const [tierError, setTierError] = useState('');
  const [tierDone, setTierDone] = useState('');
  const [savingTiers, setSavingTiers] = useState(false);
  // State chưa kịp khoá nút giữa hai lần bấm liền nhau
  const savingTiersRef = useRef(false);
  const [powerEdit, setPowerEdit] = useState(null); // { portId, value, error }
  const [printId, setPrintId] = useState(null);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const [limit, setLimit] = useState(STATIONS_SHOWN);
  const [pinnedId, setPinnedId] = useState(null); // trạm vừa lưu, luôn hiện dù nằm ngoài limit

  const loadStations = useCallback(() => {
    setLoadError('');
    Promise.all([api.get('/stations/managed'), api.get('/users')])
      .then(([list, users]) => {
        setStations(list);
        setOwners(users.filter((u) => u.role === 'owner'));
      })
      .catch((err) => setLoadError(err.message));
  }, []);

  // Tải lỗi thì để tiers = null, không mở bảng trống ra cho sửa: "Lưu bảng giá" ghi đè cả bảng đang có
  const loadTiers = useCallback(() => {
    setTierLoadError('');
    getPriceTiers()
      .then((list) => setTiers(list.map((t) => ({ minPowerKw: String(t.minPowerKw), prices: mapPrices(t.prices, String) }))))
      .catch((err) => {
        setTierLoadError(err.message);
        setTiersOpen(true);
      });
  }, []);

  useEffect(() => {
    loadStations();
    loadTiers();
    getConfig().then((cfg) => setBandHours(bandHoursText(cfg.priceBands))).catch(() => {});
  }, [loadStations, loadTiers]);

  // Danh sách dài hàng chục trạm: nút bấm trong đó mở form, khu in ở đầu trang thì phải đưa người dùng tới nơi
  useEffect(() => {
    if (!jumpTo) return;
    const el = document.getElementById(jumpTo.id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: jumpTo.block ?? 'start' });
  }, [jumpTo]);

  const numericTiers = (tiers ?? []).map((t) => ({ minPowerKw: Number(t.minPowerKw), prices: mapPrices(t.prices, Number) }));
  const priceText = (kw) => pricesText(pricesForPower(numericTiers, Number(kw)));

  const ownerName = (id) => owners.find((o) => o.id === id)?.name ?? (id ? `#${id}` : null);
  const replace = (updated) => setStations((list) => list.map((s) => (s.id === updated.id ? updated : s)));
  const needle = plain(search.trim());
  const matches = (s) =>
    plain([s.name, ownerName(s.ownerId) ?? '', ...s.ports.map((p) => p.code ?? '')].join(' ')).includes(needle);

  function changeSearch(text) {
    setSearch(text);
    setLimit(STATIONS_SHOWN);
    setPinnedId(null);
  }

  // Danh sách đang lọc mà trạm vừa lưu không còn khớp thì bỏ lọc, không thì câu báo nằm ở dòng bị ẩn
  function showStation(st, buttonId, text) {
    if (!matches(st)) changeSearch('');
    setPinnedId(st.id);
    setPowerEdit(null);
    setOpenId(st.id);
    setNote({ stationId: st.id, tone: 'ok', text });
    setJumpTo({ id: buttonId, block: 'center' });
  }

  function toggleStation(id) {
    setPowerEdit(null);
    setNote(null);
    setOpenId((current) => (current === id ? null : id));
  }

  function startEdit(st) {
    setFormError('');
    setNote(null);
    setEditingId(st.id);
    setFormOpen(true);
    setJumpTo({ id: 'station-form' });
    setForm({
      name: st.name,
      code: '',
      lat: String(st.location.lat),
      lng: String(st.location.lng),
      partnerShare: String(st.partnerSharePercent),
      ports: [],
    });
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError('');
  }

  async function submit(e) {
    e.preventDefault();
    setFormError('');
    setNote(null);
    setSubmitting(true);
    try {
      if (editingId) {
        const updated = await api.patch(`/stations/${editingId}`, toBody(form, { create: false }));
        replace(updated);
        showStation(updated, `edit-${updated.id}`, `Đã lưu ${updated.name}.`);
      } else {
        const created = await api.post('/stations', toBody(form, { create: true }));
        setStations((list) => [...list, created]);
        // Mở sẵn trạm vừa tạo để phân công quản lý ngay
        showStation(
          created,
          `owner-${created.id}`,
          `Đã tạo ${created.name} với ${created.ports.length} cổng. Phân công quản lý trạm, và tạo tài khoản MQTT cho mã trạm (mosquitto/README.md).`,
        );
      }
      resetForm();
      if (isNarrow()) setFormOpen(false);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function assignOwner(st, ownerId) {
    if (!ownerId) return;
    setNote(null);
    setBusyId(st.id);
    try {
      const updated = await api.patch(`/stations/${st.id}/assign-owner`, { ownerId: Number(ownerId) });
      replace(updated);
      setNote({ stationId: st.id, tone: 'ok', text: `${updated.name} giao cho ${ownerName(updated.ownerId)}.` });
    } catch (err) {
      setNote({ stationId: st.id, tone: 'err', text: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function deactivate(st) {
    if (!window.confirm(`Ngừng hoạt động ${st.name}? Trạm biến mất khỏi bản đồ và tài xế không bắt đầu sạc được ở đây.`)) return;
    setNote(null);
    setBusyId(st.id);
    try {
      replace(await api.delete(`/stations/${st.id}`));
      setNote({ stationId: st.id, tone: 'ok', text: `Đã ngừng hoạt động ${st.name}.` });
    } catch (err) {
      setNote({ stationId: st.id, tone: 'err', text: err.message });
    } finally {
      setBusyId(null);
    }
  }

  const setPort = (i, kw) => setForm((f) => ({ ...f, ports: f.ports.map((v, j) => (j === i ? kw : v)) }));
  const setTier = (i, key, value) => setTiers((list) => list.map((t, j) => (j === i ? { ...t, [key]: value } : t)));

  async function saveTiers() {
    if (savingTiersRef.current) return;
    setTierError('');
    setTierDone('');
    // Number('') ra 0 nên phải chặn ô trống trước khi đổi sang số
    if (tiers.some((t) => [t.minPowerKw, ...PRICE_BANDS.map((b) => t.prices[b])].some((v) => !String(v).trim()))) {
      setTierError('Hãy nhập đủ công suất và giá của từng bậc');
      return;
    }
    savingTiersRef.current = true;
    setSavingTiers(true);
    try {
      await savePriceTiers(numericTiers);
      setTierDone('Đã lưu. Phiên đang chạy giữ giá cũ.');
      // Giá từng cổng trong danh sách trạm lấy từ server
      api.get('/stations/managed').then(setStations).catch(() => {});
    } catch (err) {
      setTierError(err.message);
    } finally {
      savingTiersRef.current = false;
      setSavingTiers(false);
    }
  }

  async function savePower(st, port) {
    if (!(Number(powerEdit.value) > 0)) {
      setPowerEdit((e) => ({ ...e, error: 'Công suất phải lớn hơn 0 và không quá 360 kW' }));
      return;
    }
    setPowerEdit((e) => ({ ...e, error: '', busy: true }));
    try {
      const updated = await updatePortPower(port.id, Number(powerEdit.value));
      replace({ ...st, ports: st.ports.map((p) => (p.id === port.id ? { ...p, ...updated } : p)) });
      setPowerEdit(null);
    } catch (err) {
      setPowerEdit((e) => ({ ...e, error: err.message, busy: false }));
    }
  }

  if (stations === null) {
    return (
      <div className="ops-page">
        {loadError ? (
          <>
            <h1 className="ops-title">Trạm &amp; cổng</h1>
            <p className="ops-banner ops-banner--err" role="alert">
              {loadError}
            </p>
            <div className="ops-actions ops-actions--start">
              <Button onClick={loadStations}>Thử lại</Button>
            </div>
          </>
        ) : (
          <p className="ops-loading" role="status">
            Đang tải…
          </p>
        )}
      </div>
    );
  }

  const printStation = stations.find((s) => s.id === printId) ?? null;
  const found = stations.filter(matches);
  const shown = found.filter((s, i) => i < limit || s.id === pinnedId);
  // Dòng của trạm đã gập, hoặc không còn khớp ô tìm kiếm, thì câu báo hiện ở đầu danh sách
  const noteStation = note && !(openId === note.stationId && shown.some((s) => s.id === openId))
    ? stations.find((s) => s.id === note.stationId)
    : null;
  const activeCount = stations.filter((s) => s.isActive).length;
  const inactiveCount = stations.length - activeCount;

  return (
    <div className="ops-page">
      <header className="ops-head ops-head__row">
        <div>
          <h1 className="ops-title">Trạm &amp; cổng</h1>
          <p className="ops-lead">
            Tạo, sửa, ngừng hoạt động trạm và phân công quản lý. Tài xế chỉ thấy và sạc được ở trạm đang hoạt động.
          </p>
        </div>
        <div className="ops-summary-strip" aria-label="Tóm tắt trạm">
          <span className="ops-chip ops-chip--free">{activeCount} đang hoạt động</span>
          <span className={`ops-chip ${inactiveCount > 0 ? 'ops-chip--off' : 'ops-chip--neutral'}`}>
            {inactiveCount} đã ngừng
          </span>
        </div>
      </header>

      {printStation && (
        <section id="print-qr" tabIndex={-1} className="ops-card ops-card--pad ops-print" aria-label={`In mã QR ${printStation.name}`}>
          <div className="ops-card__head ops-print__hide">
            <h2 className="ops-card__title">In mã QR · {printStation.name}</h2>
            <div className="ops-actions">
              <Button className="btn--sm" onClick={() => window.print()}>
                In
              </Button>
              <Button
                variant="secondary"
                className="btn--sm"
                onClick={() => {
                  setJumpTo({ id: `qr-${printStation.id}`, block: 'center' });
                  setPrintId(null);
                }}
              >
                Đóng
              </Button>
            </div>
          </div>
          <div className="ops-print__grid">
            {printStation.ports.map((port) => (
              <div key={port.id} className="ops-print__cell">
                <PortQr url={`${window.location.origin}/sac/${port.code}`} code={port.code} />
                <p className="ops-print__code">{port.code ?? '—'}</p>
                <p className="ops-print__url">{`${window.location.origin}/sac/${port.code}`}</p>
                <p className="form-note">{port.maxPowerKw ?? '—'} kW</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="ops-card ops-card--pad" aria-label="Bảng giá theo công suất">
        <div className="ops-card__head ops-row--pick" onClick={() => setTiersOpen(!tiersOpen)}>
          <h2 className="ops-card__title">Bảng giá theo công suất</h2>
          <FoldButton open={tiersOpen} controls="tiers-body" label="Bảng giá" onClick={() => setTiersOpen(!tiersOpen)} />
        </div>
        {tiersOpen && (
          <div id="tiers-body">
            {tierLoadError ? (
              <>
                <p className="ops-banner ops-banner--err" role="alert">
                  {tierLoadError}
                </p>
                <div className="ops-actions ops-actions--start ops-retry">
                  <Button className="btn--sm" onClick={loadTiers}>
                    Thử lại
                  </Button>
                </div>
              </>
            ) : tiers === null ? (
              <p className="ops-loading" role="status">
                Đang tải…
              </p>
            ) : (
              <>
                {tiers.length > 0 && (
                  <div className="ops-table-wrap">
                    <table className="ops-table ops-table--compact ops-tiers">
                      <thead>
                        <tr>
                          <th scope="col">Từ (kW)</th>
                          {PRICE_BANDS.map((band) => (
                            <th key={band} scope="col">{BAND_LABEL[band]} (đ/kWh)</th>
                          ))}
                          <th scope="col" className="num">
                            <span className="visually-hidden">Thao tác</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {tiers.map((t, i) => (
                          <tr key={i}>
                            <td data-label="Từ (kW)">
                              <input
                                id={`tier-kw-${i}`}
                                aria-label={`Từ (kW), bậc ${i + 1}`}
                                className="field__input ops-select-sm"
                                type="number"
                                min="0"
                                step="any"
                                value={t.minPowerKw}
                                onChange={(e) => setTier(i, 'minPowerKw', e.target.value)}
                              />
                            </td>
                            {PRICE_BANDS.map((band) => (
                              <td key={band} data-label={`${BAND_LABEL[band]} (đ/kWh)`}>
                                <input
                                  id={`tier-${band}-${i}`}
                                  aria-label={`${BAND_LABEL[band]} (đ/kWh), bậc ${i + 1}`}
                                  className="field__input ops-select-sm"
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={t.prices[band]}
                                  onChange={(e) => setTier(i, 'prices', { ...t.prices, [band]: e.target.value })}
                                />
                                <p className="ops-tiers__vnd">{t.prices[band] !== '' && Number.isInteger(Number(t.prices[band])) && `${Number(t.prices[band]).toLocaleString('vi-VN')}đ`}</p>
                              </td>
                            ))}
                            <td className="num">
                              <Button variant="secondary" className="btn--sm" onClick={() => setTiers((l) => l.filter((_, j) => j !== i))}>
                                Xoá bậc
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {tiers.length === 0 && <p className="form-note">Phải có bậc bắt đầu từ 0 kW</p>}
                <p className="form-note ops-tiers__note">{bandHours && `${bandHours}. `}Giá không đủ trả tiền điện sau khi chia đối tác thì không lưu được.</p>
                {tierError && (
                  <p className="ops-banner ops-banner--err" role="alert">
                    {tierError}
                  </p>
                )}
                {tierDone && (
                  <p className="ops-banner ops-banner--ok" role="status">
                    {tierDone}
                  </p>
                )}
                <div className="ops-actions ops-actions--start">
                  <Button
                    variant="secondary"
                    className="btn--sm"
                    onClick={() => setTiers((l) => [...l, { minPowerKw: '', prices: mapPrices({}, () => '') }])}
                  >
                    Thêm bậc
                  </Button>
                  <Button className="btn--sm" disabled={tiers.length === 0 || savingTiers} aria-busy={savingTiers || undefined} onClick={saveTiers}>
                    Lưu bảng giá
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </section>

      <div className="ops-admin-grid">
        <form id="station-form" tabIndex={-1} aria-labelledby="station-form-h" onSubmit={submit} className="ops-card ops-card--pad ops-form-card">
          <div className="ops-card__head ops-row--pick" onClick={() => setFormOpen(!formOpen)}>
            <h2 id="station-form-h" className="ops-card__title">{editingId ? 'Sửa trạm' : 'Tạo trạm mới'}</h2>
            <FoldButton
              open={formOpen}
              controls="station-form-body"
              label={editingId ? 'Form sửa trạm' : 'Form tạo trạm'}
              onClick={() => setFormOpen(!formOpen)}
            />
          </div>
          {formOpen && (
            <div id="station-form-body" className="ops-form-card__body">
              <Input
                id="station-name"
                label="Tên trạm"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              {!editingId && (
                <Input
                  id="station-code"
                  label="Mã trạm (trùng username MQTT của mạch)"
                  required
                  placeholder="Vd: ST02"
                  autoComplete="off"
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                />
              )}
              <div className="ops-field-pair">
                <Input
                  id="station-lat"
                  label="Vĩ độ"
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  required
                  placeholder="Vd: 21.0368"
                  value={form.lat}
                  onChange={(e) => setForm({ ...form, lat: e.target.value })}
                />
                <Input
                  id="station-lng"
                  label="Kinh độ"
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  required
                  placeholder="Vd: 105.7829"
                  value={form.lng}
                  onChange={(e) => setForm({ ...form, lng: e.target.value })}
                />
              </div>
              <Input
                id="station-share"
                label="Chia cho đối tác (% tiền điện)"
                type="number"
                inputMode="numeric"
                step="1"
                min="0"
                max="50"
                required
                value={form.partnerShare}
                onChange={(e) => setForm({ ...form, partnerShare: e.target.value })}
              />
              <p className="form-note">Áp dụng cho phiên bắt đầu sau khi lưu. Phí chiếm chỗ không chia.</p>
              {!editingId && (
                <div className="field">
                  <p className="field__label">Cổng</p>
                  {form.ports.map((kw, i) => (
                    <div key={i} className="ops-actions ops-actions--start ops-port-row">
                      <Input
                        id={`station-port-${i}`}
                        label={`Cổng ${i + 1} (kW)`}
                        type="number"
                        min="1"
                        step="any"
                        required
                        value={kw}
                        onChange={(e) => setPort(i, e.target.value)}
                      />
                      <span className="form-note">{priceText(kw)}</span>
                      <Button
                        variant="secondary"
                        className="btn--sm"
                        disabled={form.ports.length <= 1}
                        onClick={() => setForm((f) => ({ ...f, ports: f.ports.filter((_, j) => j !== i) }))}
                      >
                        Xoá
                      </Button>
                    </div>
                  ))}
                  <Button
                    variant="secondary"
                    className="btn--sm"
                    disabled={form.ports.length >= MAX_PORTS}
                    onClick={() => setForm((f) => ({ ...f, ports: [...f.ports, DEFAULT_PORT_KW] }))}
                  >
                    Thêm cổng
                  </Button>
                </div>
              )}
              {formError && (
                <p className="ops-banner ops-banner--err" role="alert">
                  {formError}
                </p>
              )}
              <div className="ops-actions">
                <Button type="submit" className="btn--block" disabled={submitting} aria-busy={submitting || undefined}>
                  {submitting ? 'Đang lưu…' : editingId ? 'Lưu thay đổi' : 'Tạo trạm'}
                </Button>
                {editingId && (
                  <Button
                    variant="secondary"
                    className="btn--block"
                    onClick={() => {
                      resetForm();
                      setJumpTo({ id: 'station-form' });
                    }}
                  >
                    Thôi, tạo trạm mới
                  </Button>
                )}
              </div>
            </div>
          )}
        </form>

        <section className="ops-card" aria-label="Danh sách trạm">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Danh sách trạm</h2>
            {stations.length > 0 && (
              <input
                id="station-search"
                type="search"
                aria-label="Tìm trạm"
                placeholder="Tìm tên trạm, mã cổng, quản lý"
                className="field__input ops-search"
                value={search}
                onChange={(e) => changeSearch(e.target.value)}
              />
            )}
          </div>
          {noteStation && (
            <p className={`ops-banner ops-banner--${note.tone} ops-banner--inset`} role={note.tone === 'err' ? 'alert' : 'status'}>
              {note.tone === 'err' ? `${noteStation.name}: ${note.text}` : note.text}
            </p>
          )}
          {stations.length === 0 ? (
            <p className="ops-empty">Chưa có trạm nào.</p>
          ) : shown.length === 0 ? (
            <div className="ops-empty">
              <p>Không có trạm nào khớp &quot;{search.trim()}&quot;.</p>
              <Button variant="secondary" className="btn--sm" onClick={() => changeSearch('')}>
                Xoá tìm kiếm
              </Button>
            </div>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table ops-table--fold">
                <thead>
                  <tr>
                    <th scope="col">Trạm</th>
                    <th scope="col">Cổng</th>
                    <th scope="col" className="ops-table__opt">Quản lý</th>
                    <th scope="col" className="ops-table__toggle-col">
                      <span className="visually-hidden">Chi tiết</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((st) => {
                    const isOpen = openId === st.id;
                    return (
                      <Fragment key={st.id}>
                        <tr className={`ops-row--pick${st.isActive ? '' : ' ops-row--off'}`} onClick={() => toggleStation(st.id)}>
                          <td>
                            <strong>{st.name}</strong>
                            {!st.isActive && <p className="form-note">Đã ngừng hoạt động</p>}
                          </td>
                          <td>{portsText(st.ports)}</td>
                          <td className="ops-table__opt">{ownerName(st.ownerId) ?? 'Chưa phân công'}</td>
                          <td className="ops-table__toggle-col">
                            <FoldButton
                              open={isOpen}
                              controls={`station-${st.id}`}
                              label={`Chi tiết ${st.name}`}
                              onClick={() => toggleStation(st.id)}
                            />
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="ops-detail" id={`station-${st.id}`}>
                            <td colSpan={4}>
                              <ul className="ops-ports">
                                {st.ports.map((port) => {
                                  const editing = powerEdit?.portId === port.id;
                                  return (
                                    <li key={port.id}>
                                      <span>
                                        <strong>{port.code ?? '—'}</strong> · {port.maxPowerKw ?? '—'} kW
                                      </span>
                                      {editing ? (
                                        <div className="ops-actions ops-actions--start">
                                          <Input
                                            id={`power-${port.id}`}
                                            label={`${port.code} (kW)`}
                                            type="number"
                                            min="1"
                                            step="any"
                                            value={powerEdit.value}
                                            onChange={(e) => setPowerEdit({ ...powerEdit, value: e.target.value })}
                                          />
                                          <Button className="btn--sm" disabled={powerEdit.busy} aria-busy={powerEdit.busy || undefined} onClick={() => savePower(st, port)}>
                                            Lưu
                                          </Button>
                                          <Button variant="secondary" className="btn--sm" onClick={() => setPowerEdit(null)}>
                                            Thôi
                                          </Button>
                                          {powerEdit.error && (
                                            <p className="ops-banner ops-banner--err" role="alert">
                                              {powerEdit.error}
                                            </p>
                                          )}
                                        </div>
                                      ) : (
                                        st.isActive && (
                                          <button
                                            type="button"
                                            className="btn btn--sm"
                                            aria-label={`Sửa công suất cổng ${port.code}`}
                                            onClick={() => setPowerEdit({ portId: port.id, value: String(port.maxPowerKw ?? ''), error: '' })}
                                          >
                                            Sửa công suất
                                          </button>
                                        )
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                              <dl className="ops-facts">
                                <div>
                                  <dt>Quản lý</dt>
                                  <dd>
                                    {st.isActive ? (
                                      <select
                                        id={`owner-${st.id}`}
                                        name={`owner-${st.id}`}
                                        aria-label={`Quản lý của ${st.name}`}
                                        className="field__input ops-select-sm"
                                        disabled={busyId === st.id}
                                        value={st.ownerId ?? ''}
                                        onChange={(e) => assignOwner(st, e.target.value)}
                                      >
                                        {!st.ownerId && <option value="">Chưa phân công</option>}
                                        {owners.map((o) => (
                                          <option key={o.id} value={o.id} disabled={!o.isActive}>
                                            {o.isActive ? o.name : `${o.name} (đã khoá)`}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      ownerName(st.ownerId) ?? '—'
                                    )}
                                  </dd>
                                </div>
                                <div>
                                  <dt>Chia đối tác</dt>
                                  <dd>{st.ownerId == null ? 'Không chia' : `${st.partnerSharePercent}% tiền điện`}</dd>
                                </div>
                                <div>
                                  <dt>Toạ độ</dt>
                                  <dd>
                                    {st.location.lat.toFixed(4)}, {st.location.lng.toFixed(4)}
                                  </dd>
                                </div>
                              </dl>
                              {note?.stationId === st.id && (
                                <p className={`ops-banner ops-banner--${note.tone}`} role={note.tone === 'err' ? 'alert' : 'status'}>
                                  {note.text}
                                </p>
                              )}
                              {st.isActive && (
                                <div className="ops-actions ops-actions--start">
                                  <Button id={`edit-${st.id}`} variant="secondary" className="btn--sm" onClick={() => startEdit(st)}>
                                    Sửa trạm
                                  </Button>
                                  <Button
                                    id={`qr-${st.id}`}
                                    variant="secondary"
                                    className="btn--sm"
                                    onClick={() => {
                                      setPrintId(st.id);
                                      setJumpTo({ id: 'print-qr' });
                                    }}
                                  >
                                    In mã QR
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    className="btn--sm"
                                    disabled={busyId === st.id}
                                    aria-busy={busyId === st.id || undefined}
                                    onClick={() => deactivate(st)}
                                  >
                                    Ngừng trạm
                                  </Button>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <ShowMore shown={shown.length} total={found.length} unit="trạm" onMore={() => setLimit(limit + STATIONS_SHOWN)} />
          {!owners.some((o) => o.isActive) && (
            <div className="ops-card__foot">
              Chưa có tài khoản quản lý trạm nào đang hoạt động. Tạo ở trang &quot;Tài khoản&quot;.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
