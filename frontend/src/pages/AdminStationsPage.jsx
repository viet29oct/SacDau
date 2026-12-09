import { useEffect, useState } from 'react';
import { api } from '../api/client';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';

const EMPTY_FORM = { name: '', code: '', lat: '', lng: '', portsCount: '2' };

// Form tạo và sửa dùng chung; sửa thì không đổi được mã trạm và số cổng (contracts.md mục 4)
const toBody = (form, { create }) => {
  const body = { name: form.name.trim(), lat: Number(form.lat), lng: Number(form.lng) };
  if (create) {
    body.code = form.code.trim();
    body.portsCount = Number(form.portsCount);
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
  }, []);

  const ownerName = (id) => owners.find((o) => o.id === id)?.name ?? (id ? `#${id}` : null);
  const replace = (updated) => setStations((list) => list.map((s) => (s.id === updated.id ? updated : s)));

  function startEdit(st) {
    setFormError('');
    setDone('');
    setEditingId(st.id);
    setForm({ name: st.name, code: '', lat: String(st.location.lat), lng: String(st.location.lng), portsCount: '' });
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
          `Đã tạo ${created.name} với ${created.ports.length} cổng. Phân công quản lý để trạm nhận đặt chỗ, và tạo tài khoản MQTT cho mã trạm (mosquitto/README.md).`,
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
    if (!window.confirm(`Ngừng hoạt động ${st.name}? Trạm biến mất khỏi bản đồ và không nhận đặt chỗ.`)) return;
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

  if (stations === null) {
    return (
      <p className="loading" role="status">
        Đang tải…
      </p>
    );
  }

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">Trạm &amp; cổng</h1>
        <p className="app-lead">
          Tạo, sửa, ngừng hoạt động trạm và phân công quản lý. Trạm chỉ nhận đặt chỗ khi đang hoạt động và đã có quản lý.
        </p>
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="form-note" role="status">
          {done}
        </p>
      )}

      <div className="app-split">
        <form onSubmit={submit} className="form-panel">
          <h2 className="app-subtitle">{editingId ? 'Sửa trạm' : 'Tạo trạm mới'}</h2>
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
          {!editingId && (
            <Input
              id="station-ports"
              label="Số cổng"
              type="number"
              min="1"
              max="50"
              required
              value={form.portsCount}
              onChange={(e) => setForm({ ...form, portsCount: e.target.value })}
            />
          )}
          {formError && (
            <p className="form-error" role="alert">
              {formError}
            </p>
          )}
          <Button type="submit" className="btn--block" disabled={submitting} aria-busy={submitting || undefined}>
            {submitting ? 'Đang lưu…' : editingId ? 'Lưu thay đổi' : 'Tạo trạm'}
          </Button>
          {editingId && (
            <Button variant="secondary" className="btn--block" onClick={resetForm}>
              Thôi, tạo trạm mới
            </Button>
          )}
        </form>

        <section className="board" aria-label="Danh sách trạm">
          <div className="board__head">
            <h2 className="board__title">Danh sách trạm</h2>
            <span className="board__live">{stations.filter((s) => s.isActive).length} đang hoạt động</span>
          </div>
          {stations.length === 0 ? (
            <p className="board__note">Chưa có trạm nào.</p>
          ) : (
            <table className="board__table">
              <thead>
                <tr>
                  <th scope="col">Trạm</th>
                  <th scope="col" className="num">
                    Cổng
                  </th>
                  <th scope="col">Quản lý</th>
                  <th scope="col" className="num">
                    <span className="visually-hidden">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {stations.map((st) => (
                  <tr key={st.id} className={st.isActive ? undefined : 'board__row--down'}>
                    <td>
                      <span className="board__port">{st.name}</span>
                      <p className="form-note">
                        {st.isActive ? 'Đang hoạt động' : 'Đã ngừng hoạt động'} · {st.location.lat.toFixed(4)},{' '}
                        {st.location.lng.toFixed(4)}
                      </p>
                    </td>
                    <td className="num">{st.ports.length}</td>
                    <td>
                      {st.isActive ? (
                        <select
                          id={`owner-${st.id}`}
                          name={`owner-${st.id}`}
                          aria-label={`Quản lý của ${st.name}`}
                          className="field__input"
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
                        <div className="board__actions">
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
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!owners.some((o) => o.isActive) && (
            <p className="board__note">Chưa có tài khoản quản lý trạm nào đang hoạt động. Tạo ở trang "Tài khoản".</p>
          )}
        </section>
      </div>
    </div>
  );
}
