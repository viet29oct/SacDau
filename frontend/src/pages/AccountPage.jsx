import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import PasswordInput from '../components/auth/PasswordInput';
import '../styles/ops.css';

const EMPTY_PASSWORDS = { current: '', next: '', confirm: '' };

function FormResult({ error, done }) {
  if (error) {
    return (
      <p className="ops-banner ops-banner--err" role="alert">
        {error}
      </p>
    );
  }
  if (done) {
    return (
      <p className="ops-banner ops-banner--ok" role="status">
        {done}
      </p>
    );
  }
  return null;
}

function ProfileForm() {
  const { user, updateProfile } = useAuth();
  const [form, setForm] = useState({ name: user.name, email: user.email });
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const name = form.name.trim();
  const email = form.email.trim();
  const changed = name !== user.name || email !== user.email;

  function edit(fields) {
    setForm({ ...form, ...fields });
    setDone('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setDone('');
    // required của input vẫn cho qua tên toàn dấu cách
    if (!name) {
      setError('Hãy nhập họ tên');
      document.getElementById('account-name')?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const updated = await updateProfile(user.id, { name, email });
      setForm({ name: updated.name, email: updated.email });
      setDone('Đã lưu thông tin.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="ops-card ops-card--pad ops-form-card">
      <h2 className="ops-card__title">Thông tin cá nhân</h2>
      <Input
        id="account-name"
        label="Họ tên"
        required
        maxLength={100}
        autoComplete="name"
        value={form.name}
        onChange={(e) => edit({ name: e.target.value })}
      />
      <Input
        id="account-email"
        label="Email"
        type="email"
        hint="Dùng để đăng nhập. Đổi email thì lần sau đăng nhập bằng email mới."
        required
        autoComplete="email"
        value={form.email}
        onChange={(e) => edit({ email: e.target.value })}
      />
      <FormResult error={error} done={done} />
      <Button type="submit" className="btn--block" disabled={submitting || !changed} aria-busy={submitting || undefined}>
        {submitting ? 'Đang lưu…' : 'Lưu thông tin'}
      </Button>
    </form>
  );
}

function PasswordForm() {
  const { changePassword } = useAuth();
  const [form, setForm] = useState(EMPTY_PASSWORDS);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function edit(fields) {
    setForm({ ...form, ...fields });
    setDone('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setDone('');
    if (form.confirm !== form.next) {
      setError('Mật khẩu nhập lại không khớp');
      document.getElementById('new-password-confirm')?.focus();
      return;
    }
    setSubmitting(true);
    try {
      await changePassword(form.current, form.next);
      setForm(EMPTY_PASSWORDS);
      setDone('Đã đổi mật khẩu. Các máy khác đang đăng nhập đã bị đăng xuất.');
    } catch (err) {
      setError(err.message);
      if (err.code === 'WRONG_PASSWORD') document.getElementById('current-password')?.focus();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="ops-card ops-card--pad ops-form-card">
      <h2 className="ops-card__title">Đổi mật khẩu</h2>
      <PasswordInput
        id="current-password"
        label="Mật khẩu hiện tại"
        autoComplete="current-password"
        required
        value={form.current}
        onChange={(e) => edit({ current: e.target.value })}
      />
      <PasswordInput
        id="new-password"
        label="Mật khẩu mới"
        autoComplete="new-password"
        hint="Ít nhất 8 ký tự."
        minLength={8}
        maxLength={72}
        required
        value={form.next}
        onChange={(e) => edit({ next: e.target.value })}
      />
      <PasswordInput
        id="new-password-confirm"
        label="Nhập lại mật khẩu mới"
        autoComplete="new-password"
        maxLength={72}
        required
        value={form.confirm}
        onChange={(e) => edit({ confirm: e.target.value })}
      />
      <FormResult error={error} done={done} />
      <Button type="submit" className="btn--block" disabled={submitting} aria-busy={submitting || undefined}>
        {submitting ? 'Đang đổi…' : 'Đổi mật khẩu'}
      </Button>
    </form>
  );
}

export default function AccountPage() {
  return (
    <div className="ops-page">
      <header className="ops-head">
        <h1 className="ops-title">Tài khoản của tôi</h1>
        <p className="ops-lead">Sửa họ tên, email đăng nhập và đổi mật khẩu.</p>
      </header>
      <div className="app-split app-split--even">
        <ProfileForm />
        <PasswordForm />
      </div>
    </div>
  );
}
