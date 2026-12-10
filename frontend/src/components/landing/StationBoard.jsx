import { useState } from 'react';
import { freeCount, portState } from '../../utils/portState';

const MAX_TABS = 4;

const formatClock = (d) => d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// Bảng cổng của một trạm thật, lấy từ useLiveStations (GET /stations + port:update).
// Mặc định mở trạm đang có nhiều cổng trống nhất.
export default function StationBoard({ stations, status, updatedAt }) {
  const [pickedId, setPickedId] = useState(null);

  const ranked = [...stations].sort((a, b) => freeCount(b) - freeCount(a));
  const station = stations.find((s) => s.id === pickedId) ?? ranked[0];

  return (
    <div className="board" aria-live="polite">
      <div className="board__head">
        <span className="board__title">{stations.length > 1 || !station ? 'Cổng sạc lúc này' : station.name}</span>
        {status === 'ready' && <span className="board__live">Trực tiếp</span>}
      </div>

      {status === 'loading' && <p className="board__empty">Đang tải trạng thái cổng…</p>}
      {status === 'error' && (
        <p className="board__empty">Chưa kết nối được máy chủ. Thử tải lại trang sau ít phút.</p>
      )}
      {status === 'ready' && !station && <p className="board__empty">Chưa có trạm nào đang hoạt động.</p>}

      {station && (
        <>
          {stations.length > 1 && (
            <div className="board__tabs" role="group" aria-label="Chọn trạm">
              {ranked.slice(0, MAX_TABS).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="board__tab"
                  aria-pressed={s.id === station.id}
                  onClick={() => setPickedId(s.id)}
                >
                  {s.name}
                </button>
              ))}
            </div>
          )}

          <div className="plate board__plate">
            <span className="plate__label">Cổng đang trống</span>
            <span className="plate__figure">
              {freeCount(station)}
              <span className="plate__unit"> / {station.ports?.length ?? 0}</span>
            </span>
          </div>

          <table className="board__table">
            <thead>
              <tr>
                <th scope="col">Cổng</th>
                <th scope="col">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {station.ports?.map((p) => {
                const state = portState(p);
                return (
                  <tr key={p.id} className={state.tone === 'down' ? 'board__row--down' : undefined}>
                    <td className="board__port">Cổng {p.portNumber}</td>
                    <td className={`state state--${state.tone}`}>{state.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {updatedAt && <p className="board__note">Cập nhật lúc {formatClock(updatedAt)}, theo tin báo từ thiết bị ở cổng.</p>}
    </div>
  );
}
