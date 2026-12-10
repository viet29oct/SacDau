import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Circle, CircleMarker, GeoJSON, MapContainer, Pane, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

// Khi chưa có trạm nào thì đứng ở Hà Nội
const FALLBACK_CENTER = [21.0285, 105.8542];
const SINGLE_ZOOM = 14;
// Zoom tối thiểu khi bay về vị trí người dùng, đủ gần để thấy đường quanh mình
const LOCATE_ZOOM = 15;

// Pane riêng cho vùng trống và vị trí người dùng, dưới overlayPane (400) của chấm trạm,
// nên chấm trạm luôn nằm trên và bấm được (thứ tự JSX không quyết định thứ tự vẽ SVG)
const GAPS_PANE_Z = 350;
const ME_PANE_Z = 390;
const GAP_STYLE = { className: 'station-map__gap', weight: 2, fillOpacity: 0.35 };

function gapTooltip(feature, layer) {
  const km2 = Number(feature.properties?.dt_km2);
  const text = Number.isFinite(km2)
    ? `Vùng trống ${km2.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km²`
    : 'Vùng trống';
  layer.bindTooltip(text, { sticky: true });
}

const CROSSHAIR_SVG =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">' +
  '<circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="2"/>' +
  '<circle cx="12" cy="12" r="2" fill="currentColor"/>' +
  '<path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="2"/></svg>';

// Nút "Về vị trí của tôi": control Leaflet thường, thêm sau nút +/− nên nằm ngay dưới,
// dùng class leaflet-bar nên cùng kiểu ô vuông với nút zoom.
// Chưa có vị trí thì gọi onLocate (trình duyệt hỏi quyền), lấy được rồi mới bay tới.
function LocateControl({ here, onLocate, locating }) {
  const map = useMap();
  const latest = useRef({ here, onLocate });
  latest.current = { here, onLocate };
  const buttonRef = useRef(null);

  useEffect(() => {
    const control = L.control({ position: 'topleft' });
    control.onAdd = () => {
      const bar = L.DomUtil.create('div', 'leaflet-bar station-map__locate');
      const button = L.DomUtil.create('a', '', bar);
      button.href = '#';
      button.setAttribute('role', 'button');
      button.title = 'Về vị trí của tôi';
      button.setAttribute('aria-label', 'Về vị trí của tôi');
      button.innerHTML = CROSSHAIR_SVG;
      buttonRef.current = button;

      const flyTo = (pos) => control._map && map.flyTo([pos.lat, pos.lng], Math.max(map.getZoom(), LOCATE_ZOOM));
      L.DomEvent.disableClickPropagation(bar);
      L.DomEvent.on(button, 'click', (e) => {
        L.DomEvent.preventDefault(e);
        if (button.getAttribute('aria-busy') === 'true') return;
        const { here: pos, onLocate: locate } = latest.current;
        if (pos) flyTo(pos);
        else locate?.().then((found) => found && flyTo(found));
      });
      return bar;
    };
    control.addTo(map);
    return () => {
      control.remove();
      buttonRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    const button = buttonRef.current;
    if (!button) return;
    if (locating) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
  }, [locating]);

  return null;
}

// Dùng CircleMarker thay Marker để khỏi cần ảnh icon (Vite không tự chép ảnh của leaflet).
// Màu chấm lấy từ class trong index.css, không viết cứng ở đây.
export default function StationMap({ stations, freeCount, selectedId, onSelect, here, onLocate, locating, gaps }) {
  const points = stations.filter((s) => s.location);
  const view =
    points.length > 1
      ? { bounds: points.map((s) => [s.location.lat, s.location.lng]), boundsOptions: { padding: [40, 40] } }
      : {
          center: points[0] ? [points[0].location.lat, points[0].location.lng] : FALLBACK_CENTER,
          zoom: SINGLE_ZOOM,
        };

  return (
    <div className="station-map">
      <MapContainer {...view} scrollWheelZoom={false} className="station-map__canvas">
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        />
        <LocateControl here={here} onLocate={onLocate} locating={locating} />
        <Pane name="gaps" style={{ zIndex: GAPS_PANE_Z }}>
          {/* data của <GeoJSON> chỉ đọc lúc tạo; file chỉ tải một lần nên không cần key */}
          {gaps && (
            <GeoJSON
              data={gaps}
              style={GAP_STYLE}
              onEachFeature={gapTooltip}
            />
          )}
        </Pane>
        <Pane name="me" style={{ zIndex: ME_PANE_Z }}>
          {here && (
            <>
              {/* Vòng sai số (mét) không bắt chuột, để vẫn bấm được chấm trạm nằm trong vòng */}
              {here.accuracy > 0 && (
                <Circle
                  center={[here.lat, here.lng]}
                  radius={here.accuracy}
                  interactive={false}
                  pathOptions={{ className: 'station-map__accuracy', weight: 1, fillOpacity: 0.12 }}
                />
              )}
              <CircleMarker
                center={[here.lat, here.lng]}
                radius={7}
                pathOptions={{ className: 'station-map__me', weight: 3, fillOpacity: 1 }}
              >
                <Tooltip direction="top" offset={[0, -8]}>
                  Vị trí của bạn
                </Tooltip>
              </CircleMarker>
            </>
          )}
        </Pane>
        {points.map((s) => {
          const free = freeCount(s);
          const tone = free > 0 ? 'free' : 'down';
          return (
            // Leaflet chỉ gán className lúc tạo, nên đổi key theo tone để vẽ lại chấm khi trạng thái đổi
            <CircleMarker
              key={`${s.id}-${tone}`}
              center={[s.location.lat, s.location.lng]}
              radius={s.id === selectedId ? 14 : 10}
              pathOptions={{ className: `station-map__dot station-map__dot--${tone}`, weight: 3, fillOpacity: 1 }}
              eventHandlers={{ click: () => onSelect(s.id) }}
            >
              <Tooltip direction="top" offset={[0, -10]}>
                {s.name}: {free}/{s.ports?.length ?? 0} cổng trống
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
