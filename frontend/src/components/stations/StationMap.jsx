import { CircleMarker, MapContainer, TileLayer, Tooltip } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

// Khi chưa có trạm nào thì đứng ở Hà Nội
const FALLBACK_CENTER = [21.0285, 105.8542];
const SINGLE_ZOOM = 14;

// Dùng CircleMarker thay Marker để khỏi cần ảnh icon (Vite không tự chép ảnh của leaflet).
// Màu chấm lấy từ class trong index.css, không viết cứng ở đây.
export default function StationMap({ stations, freeCount, selectedId, onSelect }) {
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
