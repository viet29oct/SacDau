import { useEffect, useState } from 'react';

// Đếm từ 0 lên `to` một lần khi khối hiện ra. Chỉ cập nhật text, ~60 lần trong 1,2 giây.
export default function CountUp({ to, run, decimals = 0, prefix = '', suffix = '', className = '' }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run) return undefined;
    let raf = 0;
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 1200);
      setV(to * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [run, to]);
  const text = v.toFixed(decimals).replace('.', ',');
  return (
    <span className={`lx-num ${className}`} aria-label={`${prefix}${String(to).replace('.', ',')}${suffix}`}>
      <span aria-hidden="true">{prefix}{text}{suffix}</span>
    </span>
  );
}
