import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { AttributionControl, CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { clusterStations } from '../../utils/clusterStations';
import { getStationTone } from '../../utils/portState';

// Khi chưa có trạm nào thì đứng ở Hà Nội
const FALLBACK_CENTER = [21.0285, 105.8542];
const SINGLE_ZOOM = 14;
// Từ mức này không gộp nữa, để trạm trùng toạ độ vẫn mở được
const NO_CLUSTER_ZOOM = 17;
const PIN_SIZE = 36;
// Khớp .st-cluster trong stations.css, đủ rộng cho "999 trạm"
const CLUSTER_SIZE = { w: 84, h: 36 };

// Chừa chỗ cho .st-panel: nổi bên phải, từ 640px trở xuống thì nằm ở đáy
const panelPadding = () => {
  const w = window.innerWidth;
  const right = w >= 1024 ? 448 : Math.min(420, w * 0.52) + 36;
  return { paddingTopLeft: [36, 36], paddingBottomRight: w <= 640 ? [28, 290] : [right, 72] };
};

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
    iconSize: [PIN_SIZE, PIN_SIZE],
    iconAnchor: [PIN_SIZE / 2, PIN_SIZE / 2],
  });
}

function createClusterIcon(count, tone) {
  return L.divIcon({
    className: 'st-mk',
    html: `<span class="st-cluster st-cluster--${tone} keep-motion">${count} trạm</span>`,
    iconSize: [CLUSTER_SIZE.w, CLUSTER_SIZE.h],
    iconAnchor: [CLUSTER_SIZE.w / 2, CLUSTER_SIZE.h / 2],
  });
}

function zoomToStations(map, stations) {
  const { paddingTopLeft, paddingBottomRight } = panelPadding();
  const topLeft = L.point(paddingTopLeft);
  const bottomRight = L.point(paddingBottomRight);
  const bounds = L.latLngBounds(stations.map((s) => [s.location.lat, s.location.lng]));
  // NaN khi bản đồ thấp hơn phần chừa cho panel (điện thoại xoay ngang)
  const fitZoom = map.getBoundsZoom(bounds, false, topLeft.add(bottomRight)) || 0;
  const zoom = Math.min(Math.max(fitZoom, map.getZoom() + 1), NO_CLUSTER_ZOOM);
  const center = map.project(bounds.getCenter(), zoom).add(bottomRight.subtract(topLeft).divideBy(2));
  map.flyTo(map.unproject(center, zoom), zoom, { duration: 0.65, easeLinearity: 0.35 });
}

// react-leaflet không cập nhật title sau khi tạo, mà số cổng, số trạm còn trống đổi liên tục
const syncTitle = (title) => (marker) => {
  if (!marker) return;
  marker.options.title = title;
  marker.getElement()?.setAttribute('title', title);
};

// Leaflet không đổi Enter thành click cho ghim
const onActivate = (action) => ({
  click: action,
  keydown: (e) => {
    if (e.originalEvent.key === 'Enter') action();
  },
});

function StationMarkers({ points, icons, selectedId, onSelect }) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });

  const { singles, clusters } = useMemo(() => {
    if (zoom >= NO_CLUSTER_ZOOM) return { singles: points, clusters: [] };
    const byId = new Map(points.map((s) => [s.id, s]));
    const items = points
      .filter((s) => s.id !== selectedId)
      .map((s) => {
        const { x, y } = map.project([s.location.lat, s.location.lng], zoom);
        return { id: s.id, x, y, w: PIN_SIZE, h: PIN_SIZE };
      });
    const groups = clusterStations(items, CLUSTER_SIZE);
    const clustered = groups.filter((g) => g.ids.length > 1);
    const hidden = new Set(clustered.flatMap((g) => g.ids));
    return {
      singles: points.filter((s) => !hidden.has(s.id)),
      clusters: clustered.map((g) => {
        const tones = g.ids.map((id) => icons.get(id).tone);
        const tone = ['free', 'busy'].find((t) => tones.includes(t)) ?? 'down';
        const freeStations = tones.filter((t) => t === 'free').length;
        return {
          key: g.ids.join('-'),
          stations: g.ids.map((id) => byId.get(id)),
          position: map.unproject([g.x, g.y], zoom),
          icon: createClusterIcon(g.ids.length, tone),
          title: `${g.ids.length} trạm, ${freeStations} trạm còn cổng trống. Bấm để phóng to`,
        };
      }),
    };
  }, [map, points, icons, selectedId, zoom]);

  return (
    <>
      {singles.map((s) => {
        const meta = icons.get(s.id);
        const title = `${s.name}: ${meta.free}/${meta.total} cổng trống`;
        return (
          <Marker
            key={s.id}
            ref={syncTitle(title)}
            position={[s.location.lat, s.location.lng]}
            icon={meta.icon}
            zIndexOffset={meta.zIndex}
            keyboard
            title={title}
            eventHandlers={onActivate(() => onSelect(s.id))}
          />
        );
      })}
      {clusters.map((c) => (
        <Marker
          key={c.key}
          ref={syncTitle(c.title)}
          position={c.position}
          icon={c.icon}
          zIndexOffset={120}
          keyboard
          title={c.title}
          eventHandlers={onActivate(() => zoomToStations(map, c.stations))}
        />
      ))}
    </>
  );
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
    if (points.length === 1) {
      map.setView([points[0].location.lat, points[0].location.lng], SINGLE_ZOOM, { animate: false });
      return;
    }
    const bounds = L.latLngBounds(points.map((s) => [s.location.lat, s.location.lng]));
    map.fitBounds(bounds, {
      ...panelPadding(),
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
        tone,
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
          <StationMarkers points={points} icons={icons} selectedId={selectedId} onSelect={onSelect} />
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
