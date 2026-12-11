import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { freeOf } from './data';

function bubble(s, on) {
  const free = freeOf(s);
  if (on) {
    return L.divIcon({
      className: 'lx-mk lx-mk--on',
      html: `<span class="lx-pinmk"><span class="lx-pinmk__head"><b>${free}</b></span><span class="lx-pinmk__pulse"></span></span><span class="lx-mk__card"><b>${s.name}</b><i>${free}/${s.p.length} cổng trống · ${s.kw} kW</i></span>`,
      iconSize: [48, 60],
      iconAnchor: [24, 58],
    });
  }
  return L.divIcon({
    className: `lx-mk${free ? '' : ' lx-mk--full'}`,
    html: `<span>${free}</span>`,
    iconSize: [52, 52],
    iconAnchor: [26, 26],
  });
}

function Fly({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lng], 13, { duration: 0.8, easeLinearity: 0.4 });
  }, [map, target]);
  return null;
}

export default function DashMap({ stations, selected, onSelect }) {
  const icons = useMemo(() => new Map(stations.map((s) => [s.id, bubble(s, s.id === selected?.id)])), [stations, selected]);
  return (
    <MapContainer center={[21.025, 105.83]} zoom={12} scrollWheelZoom={false} className="lx-map" attributionControl>
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap" updateWhenZooming={false} keepBuffer={3} />
      {stations.map((s) => (
        <Marker
          key={s.id}
          position={[s.lat, s.lng]}
          icon={icons.get(s.id)}
          zIndexOffset={s.id === selected?.id ? 1000 : 0}
          keyboard
          title={`${s.name}: ${freeOf(s)} cổng trống`}
          eventHandlers={{ click: () => onSelect(s.id) }}
        />
      ))}
      <Fly target={selected} />
    </MapContainer>
  );
}
