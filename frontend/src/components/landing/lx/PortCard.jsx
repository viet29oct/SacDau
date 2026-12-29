import { useEffect, useMemo, useState } from 'react';
import { portState } from '../../../utils/portState';
import { DEMO_STATIONS } from './data';

// Mã cổng của trạm mẫu, cùng hình dạng với kết quả portState()
const CODE = {
  f: { text: 'Đang trống', tone: 'free' },
  c: { text: 'Đang sạc', tone: 'busy', charging: true },
  d: { text: 'Bảo trì', tone: 'down' },
};

// % pin và kW là số minh hoạ (API chưa trả), cố định theo id để không nhảy khi render lại.
function demoMetrics(seed, maxKw) {
  const h = [...String(seed)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7);
  return { pct: 38 + (h % 50), kw: Math.round(maxKw * (0.55 + (h % 40) / 100)) };
}

function toCard(live) {
  if (live?.status === 'ready' && live.stations.length) {
    return live.stations.map((s) => ({
      id: s.id,
      name: s.name,
      kw: 22,
      ports: (s.ports || [])
        .slice()
        .sort((a, b) => a.portNumber - b.portNumber)
        .map((p) => {
          const state = portState(p);
          return { id: p.id, n: p.portNumber, ...state, charging: state.tone === 'busy' && p.status === 'charging' };
        }),
    }));
  }
  return DEMO_STATIONS.slice(0, 3).map((s) => ({
    id: s.id,
    name: s.name,
    kw: s.kw,
    demo: true,
    ports: [...s.p].map((c, i) => ({ id: `${s.id}-${i}`, n: i + 1, ...CODE[c] })),
  }));
}

function Gauge({ ratio }) {
  const deg = -110 + ratio * 220;
  return (
    <svg className="pc-gauge" viewBox="0 0 64 40" aria-hidden="true">
      <path d="M6,36 A26,26 0 0 1 58,36" className="pc-gauge__track" />
      <path d="M6,36 A26,26 0 0 1 58,36" className="pc-gauge__val" pathLength="1" style={{ strokeDashoffset: 1 - ratio }} />
      <g className="pc-gauge__needle" style={{ transform: `rotate(${deg}deg)` }}>
        <line x1="32" y1="36" x2="32" y2="14" />
      </g>
      <circle cx="32" cy="36" r="3.5" />
    </svg>
  );
}

export default function PortCard({ live }) {
  const stations = useMemo(() => toCard(live), [live]);
  const [sid, setSid] = useState(null);
  const [pid, setPid] = useState(null);
  // Nhịp "trực tiếp": pin tăng dần; chưa ai bấm thì thẻ tự chuyển qua từng cổng.
  const [tick, setTick] = useState(0);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) setTick((v) => v + 1);
    }, 1600);
    return () => clearInterval(t);
  }, []);
  const st = stations.find((s) => s.id === sid) || stations[0];
  if (!st) return null;
  const firstCharging = Math.max(0, st.ports.findIndex((p) => p.charging));
  const auto = st.ports[(firstCharging + Math.floor(tick / 4)) % st.ports.length];
  const port = (touched && st.ports.find((p) => p.id === pid)) || auto;
  const base = demoMetrics(port.id, st.kw);
  const m = { ...base, pct: Math.min(99, base.pct + (tick % 4) * 2) };
  const { charging } = port;
  const lit = charging ? Math.max(1, Math.round(m.pct / 20)) : port.tone === 'free' ? 5 : 0;
  const free = st.ports.filter((p) => p.tone === 'free').length;

  return (
    <div className="pc" role="group" aria-label="Cổng sạc lúc này">
      <div className="pc__head">
        <span className="pc__title"><i className="pc__live" aria-hidden="true" />Cổng sạc lúc này</span>
        <span className="pc__free">{free}/{st.ports.length} trống</span>
      </div>
      <div className="pc__tabs" role="tablist" aria-label="Chọn trạm">
        {stations.slice(0, 3).map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={s.id === st.id} title={s.name} onClick={() => { setSid(s.id); setPid(null); setTouched(false); }}>
            <span>{s.name}</span>
          </button>
        ))}
      </div>
      <div className="pc__ports" aria-label="Chọn cổng">
        {st.ports.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`pc__port pc__port--${p.tone}`}
            aria-pressed={p.id === port.id}
            aria-label={`Cổng ${p.n}: ${p.text}`}
            onClick={() => { setPid(p.id); setTouched(true); }}
          >
            {p.n}
          </button>
        ))}
      </div>
      {/* Không aria-live: số tự đổi mỗi 1,6 giây. Nút cổng đã có nhãn đọc trạng thái */}
      <div className={`pc__detail pc__detail--${charging ? 'charging' : port.tone}`}>
        <div className="pc-bat" aria-hidden="true">
          <span className="pc-bat__body">
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} className={i < lit ? 'is-lit' : ''} style={{ '--i': i }} />
            ))}
          </span>
          <span className="pc-bat__cap" />
        </div>
        <div className="pc__nums">
          <b>{charging ? `${m.pct}%` : port.text}</b>
          <span>Cổng {port.n}{charging && ' · đang sạc'}</span>
          {(st.demo || charging) && <span>Số liệu minh hoạ</span>}
        </div>
        <div className="pc__kw">
          <Gauge ratio={charging ? m.kw / st.kw : 0} />
          <span>{charging ? m.kw : 0} kW</span>
        </div>
      </div>
    </div>
  );
}
