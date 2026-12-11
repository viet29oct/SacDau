// Thanh chuyển tình trạng để xem trọn một phiên trên mock (specs/003-app-restyle/mock).
// Chỉ hiện khi .env.local có VITE_DEMO_BAR=1; không dùng với backend thật.
import { useState } from 'react';

const STEPS = [
  ['none', 'Chưa đặt'],
  ['pending', 'Chờ cọc'],
  ['confirmed', 'Đã cọc'],
  ['checkedin', 'Check-in'],
  ['charging', 'Đang sạc'],
  ['unpaid', 'Còn nợ'],
  ['paid', 'Đã trả'],
];

export default function DemoBar({ onChange }) {
  const [at, setAt] = useState('');
  if (import.meta.env.VITE_DEMO_BAR !== '1') return null;
  async function go(s) {
    await fetch(`${import.meta.env.VITE_API_URL}/__scenario?s=${s}`);
    setAt(s);
    onChange?.();
  }
  return (
    <nav className="dv-demo" aria-label="Demo tình trạng (mock)">
      <span>Demo</span>
      {STEPS.map(([s, label]) => (
        <button key={s} type="button" aria-pressed={at === s} onClick={() => go(s)}>{label}</button>
      ))}
    </nav>
  );
}
