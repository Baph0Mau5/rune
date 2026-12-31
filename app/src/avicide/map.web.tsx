// Avicide map (desktop): the cameras to check (red), the one you are driving to (big, pulsing), the
// route to it, settled ones (green confirmed, grey false flag), where you are, and the camera's
// pin when you place it by hand.
import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBase } from '../map/base.web';
import { subscribeTrack } from '../drive/track';
import { AvicideState, CamRecord, placePin, subscribeAvicide, Target } from './store';
import { MapHidden, usePrivacy } from '../privacy';
import { addTowerLayer } from '../map/towers.web';
import { textTip } from '../maptext';

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.rune-map .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.85) contrast(.9)}
.rune-map{background:#05070a}.rune-map .leaflet-control-attribution{background:rgba(0,0,0,.6);color:#9aa}
.rune-map .leaflet-control-attribution a{color:#C8FF2E}
@keyframes avicide-pulse{0%{transform:scale(.6);opacity:.9}100%{transform:scale(2.4);opacity:0}}
.avicide-target{position:relative;width:22px;height:22px}
.avicide-target b{position:absolute;inset:0;border-radius:50%;background:#ff1a3c;border:2px solid #000;box-shadow:0 0 12px #ff1a3c}
.avicide-target i{position:absolute;inset:0;border-radius:50%;border:3px solid #ff1a3c;animation:avicide-pulse 1.6s ease-out infinite}
.rune-map.placing{cursor:crosshair}`;
  document.head.appendChild(s);
}
const targetIcon = L.divIcon({ className: '', html: '<div class="avicide-target"><i></i><b></b></div>', iconSize: [22, 22], iconAnchor: [11, 11] });

function AvicideMapInner({ targets, records, height = 460, fill = false }: { targets: Target[]; records: Record<string, CamRecord>; height?: number; fill?: boolean }) {
  const el = useRef<any>(null);
  const mapRef = useRef<any>(null);
  const layers = useRef<any>({});
  const fitted = useRef(false);

  useEffect(() => {
    addStyle();
    const node: HTMLElement = el.current;
    if (!node) return;
    node.classList.add('rune-map');
    const map = L.map(node, { zoomControl: true, preferCanvas: true }).setView([20, 0], 2);
    addBase(map);
    const offTowers = addTowerLayer(map, 'avicide');   // the estimated cell towers, with a switch in the corner
    const ly = {
      all: L.layerGroup().addTo(map),
      shadow: L.polyline([], { color: '#000', weight: 9, opacity: 0.5, interactive: false }).addTo(map),
      route: L.polyline([], { color: '#ff1a3c', weight: 5, opacity: 0.95, interactive: false }).addTo(map),
      target: L.marker([0, 0], { icon: targetIcon, interactive: false }),
      pin: L.circleMarker([0, 0], { radius: 8, color: '#000', weight: 2, fillColor: '#ffe000', fillOpacity: 1 }),
      me: L.circleMarker([0, 0], { radius: 7, color: '#000', weight: 2, fillColor: '#C8FF2E', fillOpacity: 1 }),
    };
    layers.current = ly; mapRef.current = map;
    map.on('click', (e: any) => { if ((map as any)._placing) placePin(e.latlng.lat, e.latlng.lng); });
    let follow = true;
    map.on('dragstart', () => { follow = false; });
    let lastKey: string | null = null, lastLine: number[] | null = null;
    const unsubA = subscribeAvicide((s: AvicideState) => {
      (map as any)._placing = s.placing;
      node.classList.toggle('placing', s.placing);
      const t = s.current ? targets.find((x) => x.key === s.current) : null;
      if (t) { ly.target.setLatLng([t.lat, t.lon]); if (!map.hasLayer(ly.target)) ly.target.addTo(map); } else ly.target.remove();
      if (s.pin) { ly.pin.setLatLng(s.pin); if (!map.hasLayer(ly.pin)) ly.pin.addTo(map); } else ly.pin.remove();
      const line = s.leg?.line ?? [];
      if (line !== lastLine) {
        lastLine = line;
        const ll: [number, number][] = []; for (let i = 0; i < line.length; i += 2) ll.push([line[i], line[i + 1]]);
        ly.shadow.setLatLngs(ll); ly.route.setLatLngs(ll);
        ly.route.setStyle({ dashArray: s.leg?.straight ? '4 10' : undefined });
        if (t && s.current !== lastKey) { follow = true; map.fitBounds(L.latLngBounds(ll.length ? ll : [[t.lat, t.lon]]).pad(0.2), { maxZoom: 17 }); }
      }
      lastKey = s.current;
    });
    const unsubT = subscribeTrack((tr) => {
      if (!tr.fix) { ly.me.remove(); return; }
      ly.me.setLatLng([tr.fix.lat, tr.fix.lon]); if (!map.hasLayer(ly.me)) ly.me.addTo(map);
      if (follow && lastKey) map.panTo([tr.fix.lat, tr.fix.lon], { animate: true });
    });
    const ro = new ResizeObserver(() => map.invalidateSize()); ro.observe(node);
    return () => { offTowers(); unsubA(); unsubT(); ro.disconnect(); map.remove(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The cameras.
  useEffect(() => {
    const map = mapRef.current, ly = layers.current;
    if (!map) return;
    ly.all.clearLayers();
    const pts: [number, number][] = [];
    for (const t of targets) {
      const r = records[t.key];
      const settled = r && !t.back ? r.status : null;
      const at: [number, number] = r?.status === 'confirmed' && r.lat != null ? [r.lat, r.lon!] : [t.lat, t.lon];
      pts.push(at);
      const color = settled === 'confirmed' ? '#C8FF2E' : settled === 'flagged' ? '#666' : '#ff1a3c';
      L.circleMarker(at, { radius: settled ? 5 : 6, color: '#000', weight: 1.5, fillColor: color, fillOpacity: 0.95 })
        .bindTooltip(textTip(`${t.vendor}: ${t.name || t.id}${settled ? ` · ${settled === 'confirmed' ? 'CONFIRMED' : 'false flag'}` : t.back ? ' · heard again after a false flag' : ''}`)).addTo(ly.all);
    }
    if (!fitted.current && pts.length) { fitted.current = true; map.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 15 }); }
  }, [targets, records]);

  return <View ref={el} style={[fill ? { flex: 1, minHeight: 240 } : { height }, { width: '100%', borderWidth: 2, borderColor: 'rgba(255,26,60,0.45)' }]} />;
}

// Privacy mode (privacy.tsx) covers the map.
export function AvicideMap(p: React.ComponentProps<typeof AvicideMapInner>) {
  return usePrivacy() ? <MapHidden height={p.height} fill={p.fill} /> : <AvicideMapInner {...p} />;
}
