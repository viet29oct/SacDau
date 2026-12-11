import { useEffect, useState } from 'react';

const BARS = 6;
// Màu tương phản với nền pin xanh: vàng, trắng, mực đậm, chanh, cam nhạt
const CONFETTI_COLORS = ['#FFD23F', '#FFFFFF', '#0D1F16', '#C4F03C', '#FF8A5B', '#FFFFFF'];

// Pháo giấy khi pin đầy: bung ra từ quanh viền pin (điểm trên viền chữ nhật), bay hướng ra ngoài rồi rơi.
// x, y là vị trí trên viền theo % của pin; hướng bay = từ tâm pin ra điểm đó. Tạo một lần lúc nạp module.
const ASPECT = 2.38;
const edgeBurst = (count, delay, minR, maxR) =>
  Array.from({ length: count }, (_, i) => {
    // Chia đều theo chu vi (cạnh dài gấp ASPECT lần cạnh ngắn) để mảnh rải khắp 4 cạnh
    const t = (i + Math.random() * 0.8) / count;
    const per = 2 * (ASPECT + 1);
    let d = t * per;
    let x;
    let y;
    if (d < ASPECT) { x = d / ASPECT; y = 0; }
    else if ((d -= ASPECT) < 1) { x = 1; y = d; }
    else if ((d -= 1) < ASPECT) { x = 1 - d / ASPECT; y = 1; }
    else { d -= ASPECT; x = 0; y = 1 - d; }
    const vx = (x - 0.5) * ASPECT;
    const vy = y - 0.5;
    const spread = (Math.random() - 0.5) * 0.7;
    const ang = Math.atan2(vy, vx) + spread;
    const r = minR + Math.random() * (maxR - minR);
    return {
      x: Math.round(x * 1000) / 10,
      y: Math.round(y * 1000) / 10,
      dx: Math.round(Math.cos(ang) * r),
      dy: Math.round(Math.sin(ang) * r),
      rot: Math.round(Math.random() * 720 - 360),
      size: 12 + Math.round(Math.random() * 14),
      round: Math.random() < 0.35,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      delay: delay + Math.random() * 0.14,
    };
  });
const CONFETTI = [...edgeBurst(56, 0.2, 90, 300), ...edgeBurst(34, 0.5, 60, 200)];

// Pin nền trang đăng nhập: các vạch sáng lần lượt 1 → 6, giữ đầy một nhịp rồi về 0 và lặp lại.
// fast = đang gửi đăng nhập (sạc nhanh hơn); full = đăng nhập xong (vạch liền thành một khối, dừng vòng lặp).
export default function ChargingBattery({ fast = false, full = false }) {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (full) return undefined;
    const step = fast ? 160 : 420;
    const t = setTimeout(
      () => setLevel((l) => (l >= BARS ? 0 : l + 1)),
      // Đầy thì giữ lâu hơn một nhịp, lúc về 0 cũng nghỉ ngắn trước khi sạc lại
      level >= BARS ? step * 3 : level === 0 ? step * 1.5 : step,
    );
    return () => clearTimeout(t);
  }, [level, fast, full]);

  const lit = full ? BARS : level;

  return (
    <div className={`ops-battery${full ? ' is-full' : ''}`}>
      <div className="ops-battery__shell">
        <div className="ops-battery__gloss" />
        <div className="ops-battery__sheen keep-motion" />
        <div className="ops-battery__chamber">
          {Array.from({ length: BARS }, (_, i) => (
            <span
              key={i}
              style={{ '--i': i }}
              className={`ops-battery__bar keep-motion${i < lit ? ' is-lit' : ''}${!full && i === lit - 1 ? ' is-head' : ''}`}
            />
          ))}
          {/* Đầy: các vạch khép khe, phủ một khối xanh liền */}
          {full && <span className="ops-battery__fill keep-motion" />}
        </div>
      </div>
      <div className="ops-battery__cap" />
      {full && (
        <div className="ops-confetti" aria-hidden="true">
          {CONFETTI.map((p, i) => (
            <i
              key={i}
              className={`ops-confetti__bit keep-motion${p.round ? ' is-round' : ''}`}
              style={{
                left: `${p.x}%`,
                top: `${p.y}%`,
                '--dx': `${p.dx}px`,
                '--dy': `${p.dy}px`,
                '--rot': `${p.rot}deg`,
                '--s': `${p.size}px`,
                '--c': p.color,
                '--d': `${p.delay}s`,
              }}
            />
          ))}
          <span className="ops-confetti__halo keep-motion" />
          <span className="ops-confetti__halo ops-confetti__halo--2 keep-motion" />
        </div>
      )}
    </div>
  );
}
