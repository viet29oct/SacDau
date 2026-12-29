import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import PasswordInput from '../components/auth/PasswordInput';
import { ROLE_LABEL } from '../utils/roleDashboard';
import { plain } from '../utils/text';
import '../styles/ops.css';

const EMPTY_FORM = { name: '', email: '', password: '' };

export default function AdminUsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [roleFilter, setRoleFilter] = useState('owner');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [formDone, setFormDone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoadError('');
    api
      .get('/users')
      .then(setUsers)
      .catch((err) => setLoadError(err.message));
  }, []);

  useEffect(load, [load]);

  async function createOwner(e) {
    e.preventDefault();
    setFormError('');
    setFormDone('');
    setSubmitting(true);
    try {
      const created = await api.post('/users', { ...form, email: form.email.trim(), role: 'owner' });
      setUsers((list) => [...list, created]);
      setForm(EMPTY_FORM);
      setSearch(''); // còn chữ tìm cũ thì tài khoản vừa tạo có thể bị ẩn
      setFormDone(`Đã tạo tài khoản quản lý ${created.name}. Phân công trạm ở trang "Trạm & cổng".`);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActive(u) {
    const lock = u.isActive;
    if (lock && !window.confirm(`Khoá tài khoản ${u.name}? Người này bị đăng xuất ngay, không đăng nhập lại được và mất lượt giữ trụ nếu đang có.`)) {
      return;
    }
    setError('');
    setBusyId(u.id);
    try {
      const updated = await api.patch(`/users/${u.id}/status`, { isActive: !lock });
      setUsers((list) => list.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  if (users === null) {
    return (
      <div className="ops-page">
        {loadError ? (
          <>
            <h1 className="ops-title">Tài khoản</h1>
            <p className="ops-banner ops-banner--err" role="alert">
              {loadError}
            </p>
            <div className="ops-actions ops-actions--start">
              <Button onClick={load}>Thử lại</Button>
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

  const ownerCount = users.filter((u) => u.role === 'owner').length;
  const driverCount = users.filter((u) => u.role === 'driver').length;
  const inRole = users.filter((u) => roleFilter === 'all' || u.role === roleFilter);
  const needle = plain(search.trim());
  const shown = inRole.filter((u) => plain(`${u.name} ${u.email}`).includes(needle));

  return (
    <div className="ops-page">
      <header className="ops-head ops-head__row">
        <div>
          <h1 className="ops-title">Tài khoản</h1>
          <p className="ops-lead">
            Tạo tài khoản cho quản lý trạm, khoá hoặc mở lại tài khoản. Tài xế tự đăng ký, không tạo ở đây.
          </p>
        </div>
        <div className="ops-summary-strip" aria-label="Tóm tắt tài khoản">
          <span className="ops-chip ops-chip--free">{ownerCount} quản lý</span>
          <span className="ops-chip ops-chip--neutral">{driverCount} tài xế</span>
          <span className="ops-chip ops-chip--dark">{users.length} tổng</span>
        </div>
      </header>

      <div className="ops-admin-grid">
        <form onSubmit={createOwner} className="ops-card ops-card--pad ops-form-card">
          <h2 className="ops-card__title">Tạo tài khoản quản lý trạm</h2>
          <Input
            id="owner-name"
            label="Họ tên"
            required
            autoComplete="off"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <Input
            id="owner-email"
            label="Email"
            type="email"
            required
            autoComplete="off"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <PasswordInput
            id="owner-password"
            label="Mật khẩu ban đầu"
            required
            minLength={8}
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          {formError && (
            <p className="ops-banner ops-banner--err" role="alert">
              {formError}
            </p>
          )}
          {formDone && (
            <p className="ops-banner ops-banner--ok" role="status">
              {formDone}
            </p>
          )}
          <Button type="submit" className="btn--block" disabled={submitting} aria-busy={submitting || undefined}>
            {submitting ? 'Đang tạo…' : 'Tạo tài khoản'}
          </Button>
        </form>

        <section className="ops-card" aria-label="Danh sách tài khoản">
          <div className="ops-card__head">
            <h2 className="ops-card__title">Danh sách</h2>
            <div className="ops-tabs" role="group" aria-label="Lọc theo vai trò">
              {[
                ['owner', 'Quản lý trạm'],
                ['driver', 'Tài xế'],
                ['all', 'Tất cả'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="ops-tab"
                  aria-pressed={roleFilter === value}
                  onClick={() => setRoleFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              id="user-search"
              type="search"
              aria-label="Tìm tài khoản"
              placeholder="Tìm tên, email"
              autoComplete="off"
              className="field__input ops-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {error && (
            <p className="ops-banner ops-banner--err ops-banner--inset" role="alert">
              {error}
            </p>
          )}
          {inRole.length === 0 ? (
            <p className="ops-empty">Chưa có tài khoản nào.</p>
          ) : shown.length === 0 ? (
            <div className="ops-empty">
              <p>
                Không có tài khoản nào khớp &quot;{search.trim()}&quot;
                {roleFilter !== 'all' && ` trong mục ${ROLE_LABEL[roleFilter]}`}.
              </p>
              <Button variant="secondary" className="btn--sm" onClick={() => setSearch('')}>
                Xoá tìm kiếm
              </Button>
            </div>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Tên</th>
                    <th scope="col" className="ops-table__opt">Email</th>
                    <th scope="col" className="ops-table__opt">Vai trò</th>
                    <th scope="col" className="ops-table__opt">Trạng thái</th>
                    <th scope="col" className="num">
                      <span className="visually-hidden">Thao tác</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((u) => {
                    const role = <span className="ops-chip ops-chip--neutral">{ROLE_LABEL[u.role] ?? u.role}</span>;
                    const status = (
                      <span className={`ops-chip ${u.isActive ? 'ops-chip--free' : 'ops-chip--down'}`}>
                        {u.isActive ? 'Đang hoạt động' : 'Đã khoá'}
                      </span>
                    );
                    return (
                      <tr key={u.id} className={u.isActive ? undefined : 'ops-row--down'}>
                        <td>
                          <strong>{u.name}</strong>
                          <div className="ops-table__sub">
                            <p>{u.email}</p>
                            <div className="ops-actions ops-actions--start">
                              {status}
                              {role}
                            </div>
                          </div>
                        </td>
                        <td className="ops-table__opt">{u.email}</td>
                        <td className="ops-table__opt">{role}</td>
                        <td className="ops-table__opt">{status}</td>
                        <td className="num">
                          {u.id !== me?.id && u.role !== 'admin' && (
                            <Button
                              variant="secondary"
                              className="btn--sm"
                              disabled={busyId === u.id}
                              aria-busy={busyId === u.id || undefined}
                              onClick={() => toggleActive(u)}
                            >
                              {u.isActive ? 'Khoá' : 'Mở khoá'}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {roleFilter === 'owner' && (
            <div className="ops-card__foot">
              Quản lý đang được phân công trạm thì phải phân công trạm đó cho người khác trước khi khoá.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
