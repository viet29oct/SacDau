import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import StationMap from '../stations/StationMap';
import { freeCount, portState } from '../../utils/portState';

// Bản đồ trạm công khai trên trang chủ (FEATURES.md: khách xem được bản đồ).
// Đặt chỗ vẫn cần đăng nhập, nên nút hành động đổi theo việc đã đăng nhập hay chưa.
export default function LiveMapSection({ live }) {
  const { stations, status } = live;
  const { user } = useAuth();
  const [selectedId, setSelectedId] = useState(null);
  const selected = stations.find((s) => s.id === selectedId);

  return (
    <section id="ban-do" className="section livemap" aria-labelledby="livemap-title">
      <div className="container">
        <div className="head head--split">
          <h2 id="livemap-title">Trạm nào còn cổng trống?</h2>
          <p className="lead">Chấm xanh là trạm đang có cổng trống. Bấm vào trạm để xem từng cổng.</p>
        </div>

        <div className="livemap__grid">
          <StationMap stations={stations} freeCount={freeCount} selectedId={selectedId} onSelect={setSelectedId} />

          <div className="livemap__side">
            {status === 'loading' && <p className="form-note">Đang tải danh sách trạm…</p>}
            {status === 'error' && <p className="form-note">Chưa kết nối được máy chủ nên chưa có danh sách trạm.</p>}
            {status === 'ready' && stations.length === 0 && <p className="form-note">Chưa có trạm nào đang hoạt động.</p>}

            <ul className="livemap__list" aria-label="Danh sách trạm">
              {stations.map((s) => {
                const free = freeCount(s);
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      className="livemap__item"
                      aria-pressed={s.id === selectedId}
                      onClick={() => setSelectedId(s.id === selectedId ? null : s.id)}
                    >
                      <span className="livemap__name">{s.name}</span>
                      <span className={`livemap__count ${free > 0 ? 'state--free' : 'state--down'}`}>
                        {free}/{s.ports?.length ?? 0} trống
                      </span>
                    </button>
                    {s.id === selectedId && (
                      <ul className="livemap__ports">
                        {s.ports?.map((p) => {
                          const state = portState(p);
                          return (
                            <li key={p.id}>
                              <span>Cổng {p.portNumber}</span>
                              <span className={`state state--${state.tone}`}>{state.text}</span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="livemap__cta">
              {user ? (
                <Link to="/stations" className="btn btn--primary">
                  {selected ? `Đặt chỗ ở ${selected.name}` : 'Mở trang đặt chỗ'}
                </Link>
              ) : (
                <>
                  <Link to="/register" className="btn btn--primary">
                    Đăng ký để đặt chỗ
                  </Link>
                  <Link to="/login" className="link">
                    Đã có tài khoản? Đăng nhập
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
