import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { AttributionControl, CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { getStationTone } from '../../utils/portState';

// Khi chưa có trạm nào thì đứng ở Hà Nội
const FALLBACK_CENTER = [21.0285, 105.8542];
const SINGLE_ZOOM = 14;

const escapeHtml = (str = '') =>
  String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

function createStationIcon(station, free, total, tone, active) {
  if (active) {
    return L.divIcon({
      className: `st-mk st-mk--active st-mk--${tone}`,
      html: [
        `<span class="st-pin st-pin--${tone} st-pin--active keep-motion">`,
        `<span class="st-pin__pulse keep-motion" aria-hidden="true"></span>`,
        `<span class="st-pin__num">${free}</span>`,
        `</span>`,
        `<span class="st-pin__tag keep-motion">`,
        `<b>${escapeHtml(station.name)}</b>`,
        `<i>${free}/${total} trống</i>`,
        `</span>`,
      ].join(''),
      iconSize: [46, 46],
      iconAnchor: [23, 23],
    });
  }

  return L.divIcon({
    className: `st-mk st-mk--${tone}`,
    html: `<span class="st-pin st-pin--${tone} keep-motion"><span class="st-pin__num">${free}</span></span>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

// Vùng trống (chỉ admin) vẽ ở overlayPane, nằm dưới markerPane nên ghim trạm vẫn bấm được
const GAP_STYLE = { className: 'st-gap', weight: 2, fillOpacity: 0.3 };

function gapTooltip(feature, layer) {
  const km2 = Number(feature.properties?.dt_km2);
  const text = Number.isFinite(km2)
    ? `Vùng trống ${km2.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km²`
    : 'Vùng trống';
  layer.bindTooltip(text, { sticky: true });
}

const USER_LOCATION_ICON = L.divIcon({
  className: 'st-me-mk',
  html: '<span class="st-me-pin keep-motion"><span class="st-me-pin__pulse keep-motion"></span><span class="st-me-pin__core"></span></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

function MapController({ points, selectedId, userLocation, layoutNonce }) {
  const map = useMap();
  const fittedRef = useRef(false);
  const lastSelectedRef = useRef(null);
  const lastUserRef = useRef(null);

  // Căn khung lần đầu khi có danh sách trạm (chừa chỗ cho panel nổi bên phải hoặc đáy)
  useEffect(() => {
    if (fittedRef.current || points.length === 0) return;
    fittedRef.current = true;
    const isDesktop = window.innerWidth >= 1024;
    if (points.length === 1) {
      map.setView([points[0].location.lat, points[0].location.lng], SINGLE_ZOOM, { animate: false });
      return;
    }
    const bounds = L.latLngBounds(points.map((s) => [s.location.lat, s.location.lng]));
    map.fitBounds(bounds, {
      paddingTopLeft: [36, 36],
      paddingBottomRight: isDesktop ? [448, 72] : [28, 290],
      maxZoom: 14,
      animate: false,
    });
  }, [map, points]);

  // Bay tới trạm vừa chọn, lệch nhẹ khỏi vùng bị panel che
  useEffect(() => {
    if (selectedId === lastSelectedRef.current) return;
    lastSelectedRef.current = selectedId;
    if (!selectedId) return;
    const target = points.find((s) => s.id === selectedId);
    if (!target) return;

    const zoom = Math.max(map.getZoom(), 14);
    const pt = map.project([target.location.lat, target.location.lng], zoom);
    const isDesktop = window.innerWidth >= 1024;
    const isMobile = window.innerWidth <= 640;
    const offsetPt = isDesktop
      ? L.point(pt.x + 195, pt.y)
      : isMobile
        ? L.point(pt.x, pt.y + 145)
        : L.point(pt.x + 150, pt.y);
    const adjusted = map.unproject(offsetPt, zoom);
    map.flyTo(adjusted, zoom, { duration: 0.65, easeLinearity: 0.35 });
  }, [map, points, selectedId]);

  // Bay tới vị trí hiện tại khi người dùng bấm "Vị trí của tôi"
  useEffect(() => {
    if (!userLocation) return;
    const key = `${userLocation.lat.toFixed(5)},${userLocation.lng.toFixed(5)}`;
    if (lastUserRef.current === key) return;
    lastUserRef.current = key;
    const zoom = Math.max(map.getZoom(), 13);
    map.flyTo([userLocation.lat, userLocation.lng], zoom, { duration: 0.65, easeLinearity: 0.35 });
  }, [map, userLocation]);

  // Cập nhật kích thước bản đồ khi đổi nấc panel hoặc kích thước màn hình
  useEffect(() => {
    const id = requestAnimationFrame(() => map.invalidateSize({ animate: false }));
    return () => cancelAnimationFrame(id);
  }, [map, layoutNonce]);

  useEffect(() => {
    const onResize = () => map.invalidateSize({ animate: false });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [map]);

  return null;
}

export default function StationMap({
  stations,
  freeCount,
  selectedId,
  onSelect,
  variant = 'default',
  userLocation = null,
  layoutNonce = 0,
  gaps = null,
}) {
  const points = useMemo(() => (stations ?? []).filter((s) => s.location), [stations]);

  const icons = useMemo(() => {
    if (variant !== 'stations') return null;
    const map = new Map();
    for (const s of points) {
      const free = freeCount(s);
      const total = s.ports?.length ?? 0;
      const tone = getStationTone(s, freeCount);
      const active = s.id === selectedId;
      map.set(s.id, {
        icon: createStationIcon(s, free, total, tone, active),
        free,
        total,
        zIndex: active ? 1000 : tone === 'free' ? 120 : tone === 'busy' ? 60 : 10,
      });
    }
    return map;
  }, [variant, points, freeCount, selectedId]);

  if (variant === 'stations') {
    return (
      <div className="st-map">
        <MapContainer
          center={FALLBACK_CENTER}
          zoom={12}
          scrollWheelZoom
          zoomControl
          attributionControl={false}
          className="st-map__canvas"
        >
          {/* Chỉ giữ ghi nguồn OpenStreetMap (bắt buộc theo giấy phép ODbL); bỏ tiền tố "Leaflet" */}
          <AttributionControl position="bottomright" prefix={false} />
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            maxZoom={19}
            updateWhenZooming={false}
            keepBuffer={3}
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          />
          {/* data của GeoJSON chỉ đọc lúc tạo; file chỉ tải một lần nên không cần key */}
          {gaps && <GeoJSON data={gaps} style={GAP_STYLE} onEachFeature={gapTooltip} />}
          {points.map((s) => {
            const meta = icons.get(s.id);
            return (
              <Marker
                key={s.id}
                position={[s.location.lat, s.location.lng]}
                icon={meta.icon}
                zIndexOffset={meta.zIndex}
                keyboard
                title={`${s.name}: ${meta.free}/${meta.total} cổng trống`}
                eventHandlers={{ click: () => onSelect(s.id) }}
              />
            );
          })}
          {userLocation && (
            <Marker
              position={[userLocation.lat, userLocation.lng]}
              icon={USER_LOCATION_ICON}
              zIndexOffset={900}
              interactive={false}
              title="Vị trí của bạn"
            />
          )}
          <MapController
            points={points}
            selectedId={selectedId}
            userLocation={userLocation}
            layoutNonce={layoutNonce}
          />
        </MapContainer>
      </div>
    );
  }

  // Mặc định: vừa khung tất cả các trạm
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
