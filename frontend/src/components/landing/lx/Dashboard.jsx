import { lazy, Suspense, useMemo, useState } from 'react';
import useInView from './useInView';
import CountUp from './CountUp';
import { DEMO_STATIONS, KPIS, freeOf } from './data';
import PageErrorBoundary from '../../PageErrorBoundary';

const DashMap = lazy(() => import('./DashMap'));

const FILTERS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'free', label: 'Còn trống' },
  { key: 'full', label: 'Hết cổng' },
];
const POWERS = [7, 11, 22];

// Không tải được file bản đồ thì chỉ ô này báo lỗi, phần còn lại của trang vẫn dùng được
const MAP_ERROR = (
  <div className="lx-map flex flex-col items-center justify-center gap-4 p-6 text-center">
    <p role="alert">Không tải được dữ liệu</p>
    <button type="button" className="lx-btn lx-btn--dark" onClick={() => window.location.reload()}>
      Tải lại trang
    </button>
  </div>
);

function Spark({ bars }) {
  const max = Math.max(...bars);
  return (
    <span className="lx-spark" aria-hidden="true">
      {bars.map((b, i) => (
        <i key={i} style={{ '--h': b / max, '--i': i }} className={i === bars.length - 1 ? 'is-last' : ''} />
      ))}
    </span>
  );
}

export default function Dashboard() {
  const [ref, inView] = useInView();
  const [filter, setFilter] = useState('all');
  const [minKw, setMinKw] = useState(7);
  const [sel, setSel] = useState('cg');

  const list = useMemo(
    () =>
      DEMO_STATIONS.filter((s) => s.kw >= minKw).filter((s) =>
        filter === 'free' ? freeOf(s) > 0 : filter === 'full' ? freeOf(s) === 0 : true
      ),
    [filter, minKw]
  );
  const selected = DEMO_STATIONS.find((s) => s.id === sel);

  return (
    <section id="ban-do" ref={ref} className={`lx-sec lx-dash${inView ? ' is-in' : ''}`} aria-labelledby="dash-title">
      <div className="lx-wrap">
        <div className="lx-head lx-reveal">
          <h2 id="dash-title">Trạm nào còn cổng trống?</h2>
          <p>Số bên trong mỗi chấm là số cổng đang trống. Bấm một trạm để xem từng cổng.</p>
        </div>

        <div className="lx-panel lx-reveal">
          <div className="lx-panel__top">
            <span className="lx-panel__brand">
              Bản đồ trạm
            </span>
            <span className="lx-chip">Hà Nội</span>
            <span className="lx-panel__note">Số liệu minh hoạ</span>
          </div>

          <ul className="lx-kpis">
            {KPIS.map((k) => (
              <li key={k.key} className="lx-kpi">
                <span className="lx-kpi__label">{k.label}</span>
                <CountUp className="lx-kpi__value" to={k.value} run={inView} />
                <Spark bars={k.bars} />
              </li>
            ))}
          </ul>

          <div className="lx-dash__grid">
            <div className="lx-dash__side">
              <h3 className="lx-dash__h">Trạng thái</h3>
              <div className="lx-seg" role="radiogroup" aria-label="Lọc theo cổng trống">
                {FILTERS.map((f) => (
                  <button key={f.key} type="button" role="radio" aria-checked={filter === f.key} onClick={() => setFilter(f.key)}>
                    {f.label}
                  </button>
                ))}
              </div>

              <h3 className="lx-dash__h">Công suất tối thiểu</h3>
              <div className="lx-range" role="radiogroup" aria-label="Công suất tối thiểu">
                {POWERS.map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={minKw === p} onClick={() => setMinKw(p)}>
                    {p} kW
                  </button>
                ))}
              </div>

              <h3 className="lx-dash__h">Trạm ({list.length})</h3>
              <ul className="lx-stations">
                {list.map((s) => {
                  const free = freeOf(s);
                  return (
                    <li key={s.id} style={{ '--i': list.indexOf(s) }}>
                      <button type="button" aria-pressed={s.id === sel} className="lx-st" onClick={() => setSel(s.id)}>
                        <span className="lx-st__name">{s.name}</span>
                        <span className="lx-st__area">{s.area} · {s.kw} kW</span>
                        <span className={`lx-st__free${free ? '' : ' is-full'}`}>
                          {free ? `${free}/${s.p.length} trống` : 'Hết cổng'}
                        </span>
                        <span className="lx-st__ports" aria-hidden="true">
                          {[...s.p].map((c, i) => (
                            <i key={i} className={`p-${c}`} />
                          ))}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {!list.length && <li className="lx-empty">Không có trạm nào khớp bộ lọc. Thử hạ công suất tối thiểu.</li>}
              </ul>
            </div>

            <div className="lx-dash__map">
              {inView ? (
                <PageErrorBoundary fallback={MAP_ERROR}>
                  <Suspense fallback={<div className="lx-map lx-map--skel" />}>
                    <DashMap stations={list} selected={list.includes(selected) ? selected : null} onSelect={setSel} />
                  </Suspense>
                </PageErrorBoundary>
              ) : (
                <div className="lx-map lx-map--skel" />
              )}
              <img className="lx-mascot lx-mascot--map" src="/images/mascot/landing/map.webp" width="360" height="447" alt="" loading="lazy" decoding="async" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
