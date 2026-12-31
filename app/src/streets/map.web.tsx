// Drive > Streets map (desktop/web): every street coloured by how long since it was last driven, the
// planned route on top, and the start. Click a street to see when it was last driven; in "pick start"
// mode a click sets the start instead. The base map comes from OpenFreeMap (map/base.web.ts), so that
// server sees which area the map shows.
import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBase } from '../map/base.web';
import { Bbox, BUCKETS, Coverage, Plan, PLAN_COLOR } from './store';
import { getTrack, subscribeTrack } from '../drive/track';
import { MapHidden, usePrivacy } from '../privacy';
import { addTowerLayer } from '../map/towers.web';
import { accA } from '../ui';

export type Picked = { i: number; name: string; last: number; cls: number } | null;
type Props = {
  coverage: Coverage | null; plan: Plan | null; start: [number, number] | null; stops: [number, number][]; hidden: boolean[];
  picking: boolean; selected: number | null; initial: { bbox: Bbox } | null;
  onView: (b: Bbox, zoom: number) => void; onPick: (p: [number, number]) => void; onSelect: (p: Picked) => void;
};

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.streets-map .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.6) contrast(.9) saturate(.4)}
.streets-map{background:#05070a}.streets-map .leaflet-control-attribution{background:rgba(0,0,0,.6);color:#9aa}
.streets-map .leaflet-control-attribution a{color:#C8FF2E}
.streets-stop{background:${PLAN_COLOR};color:#000;font:600 11px PlexMonoMedium,monospace;width:20px;height:20px;line-height:20px;text-align:center;border:2px solid #000;box-shadow:0 0 0 1px ${PLAN_COLOR}}.streets-map.picking{cursor:crosshair}.streets-map.picking .leaflet-interactive{cursor:crosshair}`;
  document.head.appendChild(s);
}

const segLatLngs = (c: Coverage, i: number) => {
  const out: [number, number][] = [];
  for (let j = c.off[i]; j < c.off[i + 1]; j += 2) out.push([c.coords[j], c.coords[j + 1]]);
  return out;
};

function StreetsMapInner(p: Props) {
  const el = useRef<any>(null);
  const r = useRef<any>({});
  const props = useRef(p); props.current = p;

  useEffect(() => {
    addStyle();
    const node: HTMLElement = el.current;
    if (!node) return;
    node.classList.add('streets-map');
    const map = L.map(node, { zoomControl: true, preferCanvas: true });
    const canvas = L.canvas({ padding: 0.3, tolerance: 6 });
    addBase(map);
    const offTowers = addTowerLayer(map, 'streets');   // the estimated cell towers, with a switch in the corner
    const layers = BUCKETS.map(() => L.layerGroup().addTo(map));
    const sel = L.layerGroup().addTo(map);
    const planLayer = L.layerGroup().addTo(map);
    const stopLayer = L.layerGroup().addTo(map);
    const me = L.circleMarker([0, 0], { radius: 6, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1 });
    const startMark = L.circleMarker([0, 0], { radius: 8, color: PLAN_COLOR, weight: 3, fillColor: '#000', fillOpacity: 1 });
    r.current = { map, canvas, layers, sel, planLayer, stopLayer, me, startMark };
    const init = props.current.initial?.bbox;
    const fix = getTrack().fix;
    if (fix) map.setView([fix.lat, fix.lon], 14);
    else if (init) map.fitBounds([[init[0], init[1]], [init[2], init[3]]]);
    else map.setView([20, 0], 2);
    const report = () => { const b = map.getBounds(); props.current.onView([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()], map.getZoom()); };
    map.on('moveend', report);
    map.on('click', (e: any) => {
      if (props.current.picking) { props.current.onPick([e.latlng.lat, e.latlng.lng]); return; }
      props.current.onSelect(nearest(e.latlng));
    });
    // Nearest street to a click, within 12 px.
    const nearest = (ll: any): Picked => {
      const c = props.current.coverage;
      if (!c) return null;
      const pt = map.latLngToContainerPoint(ll);
      let best = -1, bestD = 12;
      for (let i = 0; i < c.names.length; i++) {
        if (props.current.hidden[c.bucket[i]]) continue;
        let a = null as any;
        for (let j = c.off[i]; j < c.off[i + 1]; j += 2) {
          const b = map.latLngToContainerPoint([c.coords[j], c.coords[j + 1]]);
          if (a) {
            const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
            let q = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2; q = Math.max(0, Math.min(1, q));
            const d = Math.hypot(pt.x - (a.x + dx * q), pt.y - (a.y + dy * q));
            if (d < bestD) { bestD = d; best = i; }
          }
          a = b;
        }
      }
      return best < 0 ? null : { i: best, name: c.names[best], last: c.last[best], cls: c.cls[best] };
    };
    const offTrack = subscribeTrack((s) => {
      if (s.fix) { me.setLatLng([s.fix.lat, s.fix.lon]); if (!map.hasLayer(me)) me.addTo(map); } else if (map.hasLayer(me)) me.remove();
    });
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(node);
    setTimeout(report, 0);
    return () => { offTowers(); offTrack(); ro.disconnect(); map.remove(); };
  }, []);

  // Coverage: one multi-line per bucket.
  useEffect(() => {
    const { layers, canvas } = r.current;
    if (!layers) return;
    layers.forEach((l: any) => l.clearLayers());
    const c = p.coverage;
    if (!c) return;
    const per: [number, number][][][] = BUCKETS.map(() => []);
    for (let i = 0; i < c.names.length; i++) per[c.bucket[i]].push(segLatLngs(c, i));
    per.forEach((lines, b) => {
      if (!lines.length || p.hidden[b]) return;
      const never = b === BUCKETS.length - 1;
      L.polyline(lines as any, { renderer: canvas, color: BUCKETS[b].color, weight: never ? 2 : 3.5, opacity: never ? 0.55 : 0.95, interactive: false }).addTo(layers[b]);
    });
  }, [p.coverage, p.hidden]);

  useEffect(() => {
    const { sel, canvas } = r.current;
    if (!sel) return;
    sel.clearLayers();
    const c = p.coverage;
    if (c && p.selected != null && p.selected < c.names.length) {
      L.polyline(segLatLngs(c, p.selected), { renderer: canvas, color: '#fff', weight: 7, opacity: 0.9, interactive: false }).addTo(sel);
    }
  }, [p.coverage, p.selected]);

  useEffect(() => {
    const { planLayer, canvas, map } = r.current;
    if (!planLayer) return;
    planLayer.clearLayers();
    if (!p.plan) return;
    const ll: [number, number][] = [];
    for (let i = 0; i < p.plan.line.length; i += 2) ll.push([p.plan.line[i], p.plan.line[i + 1]]);
    L.polyline(ll, { renderer: canvas, color: '#000', weight: 8, opacity: 0.6, interactive: false }).addTo(planLayer);
    L.polyline(ll, { renderer: canvas, color: PLAN_COLOR, weight: 4, opacity: 1, interactive: false, dashArray: '10 6' }).addTo(planLayer);
    // Frame a new plan once.
    if (r.current.framed !== p.plan.madeAt) { r.current.framed = p.plan.madeAt; map.fitBounds(L.latLngBounds(ll).pad(0.1)); }
  }, [p.plan]);

  useEffect(() => {
    const { startMark, map } = r.current;
    if (!startMark) return;
    if (p.start) { startMark.setLatLng(p.start); if (!map.hasLayer(startMark)) startMark.addTo(map); } else if (map.hasLayer(startMark)) startMark.remove();
  }, [p.start]);

  // A route of your own: its stops, numbered.
  useEffect(() => {
    const { stopLayer } = r.current;
    if (!stopLayer) return;
    stopLayer.clearLayers();
    p.stops.forEach((st, i) => L.marker(st, { icon: L.divIcon({ className: '', html: `<div class="streets-stop">${i + 1}</div>`, iconSize: [20, 20], iconAnchor: [10, 10] }), keyboard: false, interactive: false }).addTo(stopLayer));
  }, [p.stops]);

  useEffect(() => { el.current?.classList.toggle('picking', p.picking); }, [p.picking]);

  return <View ref={el} style={{ flex: 1, minHeight: 280, width: '100%', borderWidth: 2, borderColor: accA(0.35) }} />;
}

// Privacy mode (privacy.tsx) covers the map.
export function StreetsMap(p: React.ComponentProps<typeof StreetsMapInner>) {
  return usePrivacy() ? <MapHidden fill /> : <StreetsMapInner {...p} />;
}
