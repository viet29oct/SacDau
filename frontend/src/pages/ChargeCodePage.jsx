import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Input from '../components/ui/Input';
import '../styles/driver.css';

// Nhập tay mã cổng khi không quét được QR trên trụ
export default function ChargeCodePage() {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const code = value.trim();

  function submit(e) {
    e.preventDefault();
    if (code) navigate('/sac/' + code.toUpperCase());
  }

  return (
    <div className="dv">
      <header className="dv-head">
        <h1 className="dv-title">Sạc</h1>
      </header>
      <section className="dv-hero dv-hero--light" aria-label="Nhập mã cổng">
        <form onSubmit={submit}>
          <Input id="port-code" label="Mã cổng in trên trụ (vd ST01-1)" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
          <div className="dv-hero__actions">
            <button type="submit" className="btn btn--primary dv-cta" disabled={!code}>Mở trang sạc</button>
          </div>
        </form>
      </section>
    </div>
  );
}
