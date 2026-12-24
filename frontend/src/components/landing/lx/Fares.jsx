import { useEffect, useMemo, useRef, useState } from 'react';
import useInView from './useInView';
import RollingNumber from './RollingNumber';
import { FARE, fmtVnd } from './data';

// Ba kiểu xe minh hoạ: dung lượng nhận được (kWh) và thời gian sạc (phút) ở công suất của cổng.
// Mascot lái đúng loại xe chạy theo con trỏ trên biểu đồ (cỡ theo đơn vị viewBox, bánh xe chạm đường)
const RIDE = {
  moto: { src: '/images/mascot/landing/scooter.webp', w: 36, h: 42 },
  small: { src: '/images/mascot/landing/car.webp', w: 48, h: 43 },
  suv: { src: '/images/mascot/landing/suv.webp', w: 54, h: 45 },
};

const PRESETS = [
  { key: 'moto', label: 'Xe máy điện', kwh: 3.5, min: 120 },
  { key: 'small', label: 'Ô tô cỡ nhỏ', kwh: 18, min: 60 },
  { key: 'suv', label: 'Ô tô SUV', kwh: 42, min: 150 },
];
const W = 320;
const H = 140;
// Sạc nhanh lúc đầu, chậm dần khi pin gần đầy.
const energyAt = (p, t) => p.kwh * (1 - (1 - t) ** 1.7);

export default function Fares() {
  const [ref, inView] = useInView();
  const [preset, setPreset] = useState(PRESETS[1]);
  const [t, setT] = useState(1);
  const svg = useRef(null);
  const userDriven = useRef(false);

  // Khi cuộn tới (và mỗi lần đổi kiểu xe): chạy thử một lần sạc từ 0 tới đầy để thấy tiền tăng dần.
  useEffect(() => {
    if (!inView || userDriven.current) return undefined;
    let raf = 0;
    const t0 = performance.now();
    const step = (now) => {
      if (userDriven.current) return;
      const k = Math.min(1, (now - t0) / 2600);
      setT(0.02 + 0.98 * (1 - (1 - k) ** 2));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [inView, preset]);

  const path = useMemo(() => {
    const pts = Array.from({ length: 41 }, (_, i) => {
      const x = i / 40;
      return `${i ? 'L' : 'M'}${(x * W).toFixed(1)},${(H - (energyAt(preset, x) / preset.kwh) * (H - 16) - 4).toFixed(1)}`;
    });
    return pts.join(' ');
  }, [preset]);

  const kwh = energyAt(preset, t);
  const cost = kwh * FARE.refPrice;
  const px = t * W;
  const py = H - (kwh / preset.kwh) * (H - 16) - 4;
  const minutes = Math.round(t * preset.min);

  function scrub(clientX) {
    userDriven.current = true;
    const r = svg.current.getBoundingClientRect();
    setT(Math.min(1, Math.max(0.02, (clientX - r.left) / r.width)));
  }
  function onKey(e) {
    userDriven.current = true;
    if (e.key === 'ArrowLeft') setT((v) => Math.max(0.02, v - 0.05));
    if (e.key === 'ArrowRight') setT((v) => Math.min(1, v + 0.05));
  }

  return (
    <section id="bang-gia" ref={ref} className={`lx-sec lx-fares${inView ? ' is-in' : ''}`} aria-labelledby="fares-title">
      <div className="lx-wrap lx-fares__grid">
        <div className="lx-head lx-reveal">
          <h2 id="fares-title">Giá theo công suất cổng và giờ sạc.</h2>
          <p>Cổng càng mạnh giá càng cao, sạc đêm rẻ hơn giờ cao điểm. Kéo trên biểu đồ để xem một lần sạc ở cổng {FARE.refKw} kW vào giờ bình thường tốn bao nhiêu.</p>
        </div>

        <div className="lx-wallet lx-reveal">
          <div className="lx-chart">
            <div className="lx-chart__top">
              <span className="lx-chart__name">
                Tiền điện một lần sạc<small>{preset.label} · sạc {minutes} phút · kéo trên biểu đồ để đổi</small>
              </span>
              <span className="lx-chart__kwh lx-num">{kwh.toFixed(1).replace('.', ',')} kWh</span>
            </div>
            <p className="lx-chart__fig lx-num">
              <RollingNumber text={Math.round(cost).toLocaleString('vi-VN')} />
              <span>đ</span>
            </p>
            <svg
              ref={svg}
              className="lx-chart__svg"
              viewBox={`0 0 ${W} ${H}`}
              role="slider"
              tabIndex={0}
              aria-label="Thời gian sạc"
              aria-valuemin={0}
              aria-valuemax={preset.min}
              aria-valuenow={minutes}
              aria-valuetext={`${minutes} phút, ${kwh.toFixed(1)} kWh, ${fmtVnd(cost)}`}
              onPointerMove={(e) => {
                // Trang cuộn làm con trỏ "đi qua" biểu đồ (movement = 0): không tính là người dùng kéo.
                if (e.movementX || e.movementY) scrub(e.clientX);
              }}
              onPointerDown={(e) => scrub(e.clientX)}
              onKeyDown={onKey}
            >
              <defs>
                <clipPath id="lx-past">
                  <rect x="0" y="0" width={px} height={H} />
                </clipPath>
              </defs>
              <path key={preset.key} d={path} className="lx-chart__ghost" />
              <path key={`${preset.key}-l`} d={path} className="lx-chart__line" clipPath="url(#lx-past)" pathLength="1" />
              <line x1={px} x2={px} y1="0" y2={H} className="lx-chart__cursor" />
              <image
                href={RIDE[preset.key].src}
                x={px - RIDE[preset.key].w / 2}
                y={py - RIDE[preset.key].h + 3}
                width={RIDE[preset.key].w}
                height={RIDE[preset.key].h}
                className="lx-chart__ride"
              />
            </svg>
            <div className="lx-chart__tabs" role="tablist" aria-label="Kiểu xe">
              {PRESETS.map((p) => (
                <button key={p.key} type="button" role="tab" aria-selected={p.key === preset.key} onClick={() => { userDriven.current = false; setPreset(p); }}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="lx-fside">
            <div className="lx-wcard">
              <span className="lx-wcard__label">Giá điện</span>
              <p className="lx-wcard__fig lx-num"><small>từ </small>{fmtVnd(FARE.tiers[0][1])}<small>/kWh</small></p>
              <ul className="lx-wcard__facts">
                {FARE.tiers.map(([kw, low, high], i) => {
                  const next = FARE.tiers[i + 1]?.[0];
                  const range = i === 0 ? `Dưới ${next} kW` : next ? `${kw}–${next - 1} kW` : `Từ ${kw} kW`;
                  return <li key={kw}>{range}: {low.toLocaleString('vi-VN')}–{fmtVnd(high)}/kWh</li>;
                })}
                <li>Thấp điểm 0:00–6:00, cao điểm 17:30–22:30 thứ 2–7</li>
                <li>Bảng giá chốt lúc bắt đầu sạc. Sạc sang khung giờ khác thì phần điện sau đó tính theo giá khung ấy</li>
              </ul>
            </div>
            <div className="lx-mini lx-mini--deposit">
              <img className="lx-deco lx-deco--coin" src="/images/3d/coin.webp" width="760" height="730" alt="" loading="lazy" decoding="async" />
              <span className="lx-mini__label">Ví tối thiểu</span>
              <span className="lx-mini__fig lx-num">{fmtVnd(FARE.minBalance)}</span>
              <span className="lx-mini__note">Nạp qua VNPay. Trụ tự dừng khi đủ mức bạn chọn hoặc hết số dư.</span>
            </div>
            <div className="lx-mini lx-mini--idle">
              <span className="lx-mini__label">Phí chiếm chỗ</span>
              <span className="lx-mini__fig lx-num">{fmtVnd(FARE.idlePerMin)}<small>/phút</small></span>
              <span className="lx-mini__note">Khi đã dừng sạc mà chưa rút súng quá {FARE.graceMin} phút. Tối đa {fmtVnd(FARE.idleCap)}.</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
