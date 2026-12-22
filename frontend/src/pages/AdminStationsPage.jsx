import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../api/client';
import { getPriceTiers, priceForPower, savePriceTiers, updatePortPower } from '../api/charging';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import '../styles/ops.css';

const formatVnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const DEFAULT_PORT_KW = '22';
const MAX_PORTS = 10;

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
const EMPTY_FORM = { name: '', code: '', lat: '', lng: '', partnerShare: '750', ports: [DEFAULT_PORT_KW] };

// Form tạo và sửa dùng chung; sửa thì không đổi được mã trạm và cổng (contracts.md mục 4)
const toBody = (form, { create }) => {
  const body = {
    name: form.name.trim(),
    lat: Number(form.lat),
    lng: Number(form.lng),
    partnerSharePerKwh: Number(form.partnerShare),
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
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [tiers, setTiers] = useState(null);
  const [tierError, setTierError] = useState('');
  const [tierDone, setTierDone] = useState('');
  const [savingTiers, setSavingTiers] = useState(false);
  const [powerEdit, setPowerEdit] = useState(null); // { portId, value, error }
  const [printId, setPrintId] = useState(null);

  useEffect(() => {
    Promise.all([api.get('/stations/managed'), api.get('/users')])
      .then(([list, users]) => {
        setStations(list);
        setOwners(users.filter((u) => u.role === 'owner'));
      })
      .catch((err) => {
        setStations([]);
        setError(err.message);
      });
    getPriceTiers()
      .then((list) => setTiers(list.map((t) => ({ minPowerKw: String(t.minPowerKw), pricePerKwh: String(t.pricePerKwh) }))))
      .catch((err) => {
        setTiers([]);
        setTierError(err.message);
      });
  }, []);

  const numericTiers = (tiers ?? []).map((t) => ({ minPowerKw: Number(t.minPowerKw), pricePerKwh: Number(t.pricePerKwh) }));
  const priceText = (kw) => {
    const price = priceForPower(numericTiers, Number(kw));
    return price == null ? '—' : `${formatVnd(price)}/kWh`;
  };

  const ownerName = (id) => owners.find((o) => o.id === id)?.name ?? (id ? `#${id}` : null);
  const replace = (updated) => setStations((list) => list.map((s) => (s.id === updated.id ? updated : s)));

  function startEdit(st) {
    setFormError('');
    setDone('');
    setEditingId(st.id);
    setForm({
      name: st.name,
      code: '',
      lat: String(st.location.lat),
      lng: String(st.location.lng),
      partnerShare: String(st.partnerSharePerKwh ?? 750),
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
    setDone('');
    setSubmitting(true);
    try {
      if (editingId) {
        const updated = await api.patch(`/stations/${editingId}`, toBody(form, { create: false }));
        replace(updated);
        setDone(`Đã lưu trạm ${updated.name}.`);
      } else {
        const created = await api.post('/stations', toBody(form, { create: true }));
        setStations((list) => [...list, created]);
        setDone(
          `Đã tạo ${created.name} với ${created.ports.length} cổng. Phân công quản lý trạm, và tạo tài khoản MQTT cho mã trạm (mosquitto/README.md).`,
        );
      }
      resetForm();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function assignOwner(st, ownerId) {
    if (!ownerId) return;
    setError('');
    setDone('');
    setBusyId(st.id);
    try {
      const updated = await api.patch(`/stations/${st.id}/assign-owner`, { ownerId: Number(ownerId) });
      replace(updated);
      setDone(`${updated.name} giao cho ${ownerName(updated.ownerId)}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function deactivate(st) {
    if (!window.confirm(`Ngừng hoạt động ${st.name}? Trạm biến mất khỏi bản đồ và tài xế không bắt đầu sạc được ở đây.`)) return;
    setError('');
    setDone('');
    setBusyId(st.id);
    try {
      replace(await api.delete(`/stations/${st.id}`));
      setDone(`Đã ngừng hoạt động ${st.name}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  const setPort = (i, kw) => setForm((f) => ({ ...f, ports: f.ports.map((v, j) => (j === i ? kw : v)) }));
  const setTier = (i, key, value) => setTiers((list) => list.map((t, j) => (j === i ? { ...t, [key]: value } : t)));

  async function saveTiers() {
    setTierError('');
    setTierDone('');
    setSavingTiers(true);
    try {
      await savePriceTiers(numericTiers);
      setTierDone('Đã lưu. Phiên đang chạy giữ giá cũ.');
    } catch (err) {
      setTierError(err.message);
    } finally {
      setSavingTiers(false);
    }
  }

  async function savePower(st, port) {
    setPowerEdit((e) => ({ ...e, error: '', busy: true }));
    try {
      const updated = await updatePortPower(port.id, Number(powerEdit.value));
      replace({ ...st, ports: st.ports.map((p) => (p.id === port.id ? { ...p, ...updated } : p)) });
      setPowerEdit(null);
    } catch (err) {
      const msg = err.code === 'PORT_UNAVAILABLE' ? 'Cổng đang có phiên, chưa đổi được công suất' : err.message;
      setPowerEdit((e) => ({ ...e, error: msg, busy: false }));
    }
  }

  if (stations === null) {
    return (
      <div className="ops-page">
        <p className="ops-loading" role="status">
          Đang tải…
        </p>
      </div>
    );
  }

  const printStation = stations.find((s) => s.id === printId) ?? null;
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
          <span className={`ops-chip ${inactiveCount > 0 ? 'ops-chip--down' : 'ops-chip--neutral'}`}>
            {inactiveCount} đã ngừng
          </span>
        </div>
      </header>

      {error && (
        <p className="ops-banner ops-banner--err" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="ops-banner ops-banner--ok" role="status">
          {done}
        </p>
      )}

      {printStation && (
        <section className="ops-card ops-card--pad ops-print" aria-label={`In mã QR ${printStation.name}`}>
          <div className="ops-card__head ops-print__hide">
            <h2 className="ops-card__title">In mã QR · {printStation.name}</h2>
            <div className="ops-actions">
              <Button className="btn--sm" onClick={() => window.print()}>
                In
              </Button>
              <Button variant="secondary" className="btn--sm" onClick={() => setPrintId(null)}>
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
                <p className="form-note">
                  {port.maxPowerKw ?? '—'} kW · {port.pricePerKwh == null ? '—' : `${formatVnd(port.pricePerKwh)}/kWh`}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="ops-card ops-card--pad" aria-label="Bảng giá theo công suất">
        <div className="ops-card__head">
          <h2 className="ops-card__title">Bảng giá theo công suất</h2>
        </div>
        {tiers === null ? (
          <p className="ops-loading" role="status">
            Đang tải…
          </p>
        ) : (
          <>
            {tiers.length > 0 && (
              <div className="ops-table-wrap">
                <table className="ops-table ops-table--compact">
                  <thead>
                    <tr>
                      <th scope="col">Từ (kW)</th>
                      <th scope="col">Giá/kWh (đ)</th>
                      <th scope="col" className="num">
                        <span className="visually-hidden">Thao tác</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {tiers.map((t, i) => (
                      <tr key={i}>
                        <td>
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
                        <td>
                          <input
                            id={`tier-price-${i}`}
                            aria-label={`Giá/kWh (đ), bậc ${i + 1}`}
                            className="field__input ops-select-sm"
                            type="number"
                            min="0"
                            step="1"
                            value={t.pricePerKwh}
                            onChange={(e) => setTier(i, 'pricePerKwh', e.target.value)}
                          />
                        </td>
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
                onClick={() => setTiers((l) => [...l, { minPowerKw: '', pricePerKwh: '' }])}
              >
                Thêm bậc
              </Button>
              <Button className="btn--sm" disabled={tiers.length === 0 || savingTiers} aria-busy={savingTiers || undefined} onClick={saveTiers}>
                Lưu bảng giá
              </Button>
            </div>
          </>
        )}
      </section>

      <div className="ops-admin-grid">
        <form onSubmit={submit} className="ops-card ops-card--pad ops-form-card">
          <h2 className="ops-card__title">{editingId ? 'Sửa trạm' : 'Tạo trạm mới'}</h2>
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
            label="Chia cho đối tác (đ/kWh)"
            type="number"
            inputMode="numeric"
            step="1"
            min="0"
            max="3900"
            required
            value={form.partnerShare}
            onChange={(e) => setForm({ ...form, partnerShare: e.target.value })}
          />
          <p className="form-note">Áp dụng cho phiên bắt đầu sau khi lưu. Phí chiếm chỗ không chia.</p>
          {!editingId && (
            <div className="field">
              <p className="field__label">Cổng</p>
              {form.ports.map((kw, i) => (
                <div key={i} className="ops-actions ops-actions--start">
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
              <Button variant="secondary" className="btn--block" onClick={resetForm}>
                Thôi, tạo trạm mới
              </Button>
            )}
          </div>
        </form>

        <section className="ops-card" aria-label="Danh sách trạm">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Danh sách trạm</h2>
            <span className="ops-chip ops-chip--free">{activeCount} đang hoạt động</span>
          </div>
          {stations.length === 0 ? (
            <p className="ops-empty">Chưa có trạm nào.</p>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Trạm</th>
                    <th scope="col">Cổng</th>
                    <th scope="col">Quản lý</th>
                    <th scope="col" className="num">
                      <span className="visually-hidden">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {stations.map((st) => (
                    <tr key={st.id} className={st.isActive ? undefined : 'ops-row--down'}>
                      <td>
                        <div className="ops-actions ops-actions--start">
                          <strong>{st.name}</strong>
                          <span className={`ops-chip ${st.isActive ? 'ops-chip--free' : 'ops-chip--down'}`}>
                            {st.isActive ? 'Đang hoạt động' : 'Đã ngừng hoạt động'}
                          </span>
                        </div>
                        <p className="form-note">
                          {st.location.lat.toFixed(4)}, {st.location.lng.toFixed(4)}
                        </p>
                        <p className="form-note">
                          {st.ownerId == null
                            ? 'Công ty tự vận hành, không chia'
                            : `Chia đối tác ${formatVnd(st.partnerSharePerKwh)}/kWh`}
                        </p>
                      </td>
                      <td>
                        {st.ports.map((port) => {
                          const editing = powerEdit?.portId === port.id;
                          return (
                            <div key={port.id}>
                              <p className="form-note">
                                <strong>{port.code ?? '—'}</strong> · {port.maxPowerKw ?? '—'} kW ·{' '}
                                {port.pricePerKwh == null ? '—' : `${formatVnd(port.pricePerKwh)}/kWh`}
                              </p>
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
                                  <Button
                                    variant="secondary"
                                    className="btn--sm"
                                    onClick={() => setPowerEdit({ portId: port.id, value: String(port.maxPowerKw ?? ''), error: '' })}
                                  >
                                    Sửa công suất
                                  </Button>
                                )
                              )}
                            </div>
                          );
                        })}
                      </td>
                      <td>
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
                      </td>
                      <td className="num">
                        {st.isActive && (
                          <div className="ops-actions">
                            <Button variant="secondary" className="btn--sm" onClick={() => startEdit(st)}>
                              Sửa
                            </Button>
                            <Button
                              variant="secondary"
                              className="btn--sm"
                              disabled={busyId === st.id}
                              aria-busy={busyId === st.id || undefined}
                              onClick={() => deactivate(st)}
                            >
                              Ngừng
                            </Button>
                            <Button variant="secondary" className="btn--sm" onClick={() => setPrintId(st.id)}>
                              In mã QR
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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
