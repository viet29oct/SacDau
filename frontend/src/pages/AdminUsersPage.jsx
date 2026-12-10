import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import PasswordInput from '../components/ui/PasswordInput';

const ROLE_LABEL = { driver: 'Tài xế', owner: 'Quản lý trạm', admin: 'Quản trị viên' };
const EMPTY_FORM = { name: '', email: '', password: '' };

export default function AdminUsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [roleFilter, setRoleFilter] = useState('owner');
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [formDone, setFormDone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/users')
      .then(setUsers)
      .catch((err) => {
        setUsers([]);
        setError(err.message);
      });
  }, []);

  async function createOwner(e) {
    e.preventDefault();
    setFormError('');
    setFormDone('');
    setSubmitting(true);
    try {
      const created = await api.post('/users', { ...form, email: form.email.trim(), role: 'owner' });
      setUsers((list) => [...list, created]);
      setForm(EMPTY_FORM);
      setFormDone(`Đã tạo tài khoản quản lý ${created.name}. Phân công trạm ở trang "Trạm & cổng".`);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActive(u) {
    const lock = u.isActive;
    if (lock && !window.confirm(`Khoá tài khoản ${u.name}? Người này bị đăng xuất ngay và không đăng nhập lại được.`)) {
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
      <p className="loading" role="status">
        Đang tải…
      </p>
    );
  }

  const shown = users.filter((u) => roleFilter === 'all' || u.role === roleFilter);

  return (
    <div className="app-stack">
      <Card className="app-head">
        <h1 className="app-title">Tài khoản</h1>
        <p className="app-lead">
          Tạo tài khoản cho quản lý trạm, khoá hoặc mở lại tài khoản. Tài xế tự đăng ký, không tạo ở đây.
        </p>
      </Card>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className="app-split">
        <form onSubmit={createOwner} className="form-panel">
          <h2 className="app-subtitle">Tạo tài khoản quản lý trạm</h2>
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
            <p className="form-error" role="alert">
              {formError}
            </p>
          )}
          {formDone && (
            <p className="form-note" role="status">
              {formDone}
            </p>
          )}
          <Button type="submit" className="btn--block" disabled={submitting} aria-busy={submitting || undefined}>
            {submitting ? 'Đang tạo…' : 'Tạo tài khoản'}
          </Button>
        </form>

        <section className="board" aria-label="Danh sách tài khoản">
          <div className="board__head on-ink">
            <h2 className="board__title">Danh sách</h2>
            <div className="board__actions">
              {[
                ['owner', 'Quản lý trạm'],
                ['driver', 'Tài xế'],
                ['all', 'Tất cả'],
              ].map(([value, label]) => (
                <Button
                  key={value}
                  variant={roleFilter === value ? 'primary' : 'secondary'}
                  className="btn--sm"
                  aria-pressed={roleFilter === value}
                  onClick={() => setRoleFilter(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="board__note">Chưa có tài khoản nào.</p>
          ) : (
            <table className="board__table">
              <thead>
                <tr>
                  <th scope="col">Tên</th>
                  <th scope="col">Email</th>
                  <th scope="col">Vai trò</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col" className="num">
                    <span className="visually-hidden">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.id} className={u.isActive ? undefined : 'board__row--down'}>
                    <td className="board__port">{u.name}</td>
                    <td>{u.email}</td>
                    <td>{ROLE_LABEL[u.role] ?? u.role}</td>
                    <td className={`state state--${u.isActive ? 'free' : 'down'}`}>
                      {u.isActive ? 'Đang hoạt động' : 'Đã khoá'}
                    </td>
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
                ))}
              </tbody>
            </table>
          )}
          {roleFilter === 'owner' && (
            <p className="board__note">Quản lý đang được phân công trạm thì phải phân công trạm đó cho người khác trước khi khoá.</p>
          )}
        </section>
      </div>
    </div>
  );
}
