// Live drive map (desktop/web build): Leaflet on the slate base map (map/base.web.ts).
// Draws the track as the pixel mosaic with fog where nothing was driven, the current position, capture points (Wi-Fi lime, Bluetooth cyan, Sub-GHz pink)
// and LoRa nodes heard by boards (amber).
// The base map comes from OpenFreeMap, so that server sees which area the map shows.
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBase } from '../map/base.web';
import { MosaicRoute } from '../map/mosaic.web';
import { HudButton, Body } from '../hudkit';
import { clearTrack, openTracksFolder, subscribeTrack, TrackState, CapturePoint } from './track';
import { altText, label as acLabel, onMap, startAdsbFeed, subscribeAdsb, typeText } from '../adsb/store';
import { BoardLoraNode, NET_LABEL, subscribeBoardLora } from '../lora/boards';
import { PLAN_COLOR, subscribeStreets } from '../streets/store';
import { subscribeAlerts } from '../alerts/store';
import { MapHidden, usePrivacy } from '../privacy';
import { addTowerLayer } from '../map/towers.web';
import { textTip } from '../maptext';
import { accA } from '../ui';

// An aircraft: a plane pointing up, turned to its track (ADS-B purple, as on the SIGINT map).
const PLANE = '<svg viewBox="0 0 24 24" width="22" height="22"><path fill="#b18cff" stroke="#000" stroke-width="1" d="M12 1.5c.9 0 1.4 1 1.4 2.2v5.6l8.1 4.6v2l-8.1-2.4v5l2.3 1.7v1.6L12 20.9l-3.7.9v-1.6l2.3-1.7v-5l-8.1 2.4v-2l8.1-4.6V3.7c0-1.2.5-2.2 1.4-2.2z"/></svg>';
const planeIcon = (track: number | null) => L.divIcon({ className: 'rune-plane', html: `<div style="transform:rotate(${Math.round(track ?? 0)}deg);width:22px;height:22px">${PLANE}</div>`, iconSize: [22, 22], iconAnchor: [11, 11] });

const COLOR = { wifi: '#C8FF2E', ble: '#00e5ff', subghz: '#ff246e', cell: '#b388ff' } as const;
const LORA = '#ffb020';   // LoRa amber, as on the SIGINT map

// A LoRa node: filled where it says it is, a ring where we heard it when it has not said.
const loraTip = (n: BoardLoraNode, own: boolean) => {
  const d = Math.round((Date.now() - n.last) / 1000);
  const ago = d < 60 ? `${d}s` : d < 3600 ? `${Math.floor(d / 60)}m` : `${Math.floor(d / 3600)}h`;
  return `LoRa ${NET_LABEL[n.net]}: ${n.name || n.id} · ${n.rssi} dBm · ${n.hops} hop${n.hops === 1 ? '' : 's'} · ${ago} ago · via ${n.from}${own ? '' : ' · no position: where we heard it'}`;
};

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.rune-map .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.85) contrast(.9)}
.rune-map{background:#05070a}.rune-map .leaflet-control-attribution{background:rgba(0,0,0,.6);color:#9aa}
.rune-map .leaflet-control-attribution a{color:#C8FF2E}`;
  document.head.appendChild(s);
}

// fill: take the height the parent gives (Drive > Live on a desktop screen) instead of a fixed one.
// bare: no button row under the map (short screens; dragging the map still stops following).
function LiveMapInner({ height = 460, fill = false, bare = false }: { height?: number; fill?: boolean; bare?: boolean }) {
  const el = useRef<any>(null);
  const followRef = useRef(true);
  const [follow, setFollow] = useState(true);
  const [counts, setCounts] = useState({ track: 0, points: 0, fix: false, file: '' as string });
  const [loraOnMap, setLoraOnMap] = useState(0);

  useEffect(() => {
    addStyle();
    const node: HTMLElement = el.current;
    if (!node) return;
    node.classList.add('rune-map');
    const map = L.map(node, { zoomControl: true, attributionControl: true, preferCanvas: true }).setView([20, 0], 2);
    addBase(map);
    const offTowers = addTowerLayer(map, 'drive');   // the estimated cell towers, with a switch in the corner
    // The route planned in Drive > Streets, under the track, when "show on the Live map" is on.
    const planShadow = L.polyline([], { color: '#000', weight: 8, opacity: 0.5, interactive: false }).addTo(map);
    const planLine = L.polyline([], { color: PLAN_COLOR, weight: 4, opacity: 0.95, dashArray: '10 6', interactive: false }).addTo(map);
    // Devices on the alert list heard now: where Rune guesses they are (a rough circle).
    const alertLayer = L.layerGroup().addTo(map);
    const unsubAlerts = subscribeAlerts((st) => {
      alertLayer.clearLayers();
      for (const a of st.live) {
        if (!a.est || Date.now() - a.lastAt > 120000) continue;
        const r = Math.max(30, Math.min(250, (Number.isFinite(a.est.distM) ? a.est.distM : 100) * 0.4));
        L.circle([a.est.lat, a.est.lon], { radius: r, color: '#ff246e', weight: 2, dashArray: '6 5', fillColor: '#ff246e', fillOpacity: 0.12, interactive: false }).addTo(alertLayer);
        L.circleMarker([a.est.lat, a.est.lon], { radius: 7, color: '#000', weight: 2, fillColor: '#ff246e', fillOpacity: 1 })
          .bindTooltip(textTip(`ALERT ${a.name} · ${a.rssi} dBm · rough position`), { permanent: false }).addTo(alertLayer);
      }
    });
    let planAt = 0;
    const unsubPlan = subscribeStreets((st) => {
      const pl = st.onLive ? st.plan : null;
      if ((pl?.madeAt ?? 0) === planAt) return;
      planAt = pl?.madeAt ?? 0;
      const ll: [number, number][] = [];
      if (pl) for (let i = 0; i < pl.line.length; i += 2) ll.push([pl.line[i], pl.line[i + 1]]);
      planShadow.setLatLngs(ll); planLine.setLatLngs(ll);
    });
    const line = new MosaicRoute({ fog: true }).addTo(map);
    const dots = L.layerGroup().addTo(map);
    const me = L.circleMarker([0, 0], { radius: 7, color: '#000', weight: 2, fillColor: '#ffffff', fillOpacity: 1 });
    let centred = false;
    map.on('dragstart', () => { followRef.current = false; setFollow(false); });
    // The points list is a sliding window (newest MAX_POINTS), so once full its length stops growing:
    // find the last point drawn by identity, not by count (counting stopped new dots at 5,000).
    const marks: L.CircleMarker[] = [];
    let lastDrawn: CapturePoint | null = null;

    let lastTrack: TrackState['track'][number] | null = null;

    const update = (s: TrackState) => {
      // The route the same way: append what is new (rebuilding the heat cells every 2 s for the whole
      // drive was one of the live map's big allocators), start over when the track was cleared.
      const fromT = lastTrack ? s.track.lastIndexOf(lastTrack) + 1 : 0;
      const ll = (from: number) => s.track.slice(from).map((p) => [p.lat, p.lon] as [number, number]);
      if (fromT === 0) line.setRoute(ll(0)); else if (fromT < s.track.length) line.appendRoute(ll(fromT));
      lastTrack = s.track[s.track.length - 1] ?? null;
      const from = lastDrawn ? s.points.lastIndexOf(lastDrawn) + 1 : 0;
      if (from === 0 && marks.length) { dots.clearLayers(); marks.length = 0; }   // cleared, or a jump past the window
      for (let i = from; i < s.points.length; i++) {
        const p = s.points[i];
        marks.push(L.circleMarker([p.lat, p.lon], { radius: 4, weight: 0, fillColor: COLOR[p.kind], fillOpacity: 0.85 })
          .bindTooltip(textTip(`${p.kind === 'subghz' ? 'Sub-GHz' : p.kind === 'ble' ? 'Bluetooth' : p.kind === 'cell' ? 'Cell' : 'Wi-Fi'}: ${p.label}`))
          .addTo(dots));
      }
      for (const m of marks.splice(0, Math.max(0, marks.length - s.points.length))) dots.removeLayer(m);
      lastDrawn = s.points[s.points.length - 1] ?? null;
      if (s.fix) {
        me.setLatLng([s.fix.lat, s.fix.lon]);
        if (!map.hasLayer(me)) me.addTo(map);
        // Following keeps you in the middle at whatever zoom you chose: it zooms in only for the
        // first fix (it used to force zoom 15+ on every update, undoing a zoom-out 2 s later).
        if (followRef.current) {
          if (!centred) map.setView([s.fix.lat, s.fix.lon], 17, { animate: false });
          else map.panTo([s.fix.lat, s.fix.lon], { animate: true });
        }
        centred = true;
      } else if (map.hasLayer(me)) me.remove();
      setCounts({ track: s.track.length, points: s.points.length, fix: !!s.fix, file: s.file ?? '' });
    };
    const unsub = subscribeTrack(update);
    // Aircraft from this computer's SDRs: one marker each, moved and turned as they report.
    const planes = new Map<string, { m: L.Marker; track: number | null }>();
    let planesFitted = false;
    const planeLayer = L.layerGroup().addTo(map);
    startAdsbFeed();
    const unsubAdsb = subscribeAdsb((st) => {
      const now = Date.now(), live = new Set<string>();
      for (const a of st.aircraft) {
        if (!onMap(a, now)) continue;
        live.add(a.hex);
        const tip = `${acLabel(a)} · ${typeText(a)} · ${altText(a)}${a.gs != null ? ` · ${Math.round(a.gs)} kt` : ''}`;
        const p = planes.get(a.hex);
        if (!p) {
          const m = L.marker([a.lat!, a.lon!], { icon: planeIcon(a.track), keyboard: false }).bindTooltip(textTip(tip)).addTo(planeLayer);
          planes.set(a.hex, { m, track: a.track });
        } else {
          p.m.setLatLng([a.lat!, a.lon!]);
          if (p.track !== a.track) { p.m.setIcon(planeIcon(a.track)); p.track = a.track; }
          p.m.setTooltipContent(textTip(tip));
        }
      }
      for (const [hex, p] of planes) if (!live.has(hex)) { p.m.remove(); planes.delete(hex); }
      // No GPS fix yet (nothing else to centre on): show where the aircraft are, once.
      if (!centred && !planesFitted && planes.size && followRef.current) {
        planesFitted = true;
        map.fitBounds(L.latLngBounds([...planes.values()].map((p) => p.m.getLatLng())).pad(0.3), { maxZoom: 9 });
      }
    });
    // LoRa nodes heard by boards: one marker per node, moved when it reports a new position.
    const loraLayer = L.layerGroup().addTo(map);
    const loraMarks = new Map<string, { m: L.CircleMarker; own: boolean }>();
    let loraCount = 0;
    const unsubLora = subscribeBoardLora((st) => {
      for (const n of st.nodes) {
        const own = n.lat != null && n.lon != null;
        const at: [number, number] | null = own ? [n.lat!, n.lon!] : n.heardLat != null && n.heardLon != null ? [n.heardLat, n.heardLon] : null;
        if (!at) continue;
        const cur = loraMarks.get(n.key);
        if (cur && cur.own !== own) { cur.m.remove(); loraMarks.delete(n.key); }
        const ex = loraMarks.get(n.key);
        if (!ex) {
          const m = L.circleMarker(at, own ? { radius: 6, color: '#000', weight: 1, fillColor: LORA, fillOpacity: 0.95 } : { radius: 6, color: LORA, weight: 2, fillOpacity: 0, dashArray: '3 3' })
            .bindTooltip(textTip(loraTip(n, own))).addTo(loraLayer);
          loraMarks.set(n.key, { m, own });
        } else { ex.m.setLatLng(at); ex.m.setTooltipContent(textTip(loraTip(n, own))); }
      }
      loraCount = loraMarks.size;
      setLoraOnMap(loraCount);
    });
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(node);
    return () => { offTowers(); unsub(); unsubAdsb(); unsubLora(); unsubPlan(); unsubAlerts(); ro.disconnect(); map.remove(); };
  }, []);

  // The map centres on the next position update (every 2 s).
  const recentre = () => { followRef.current = true; setFollow(true); };
  return (
    <View style={fill ? { flex: 1, minHeight: 0, gap: 6 } : { gap: 8 }}>
      <View ref={el} style={[fill ? { flex: 1, minHeight: 60 } : { height }, { width: '100%', borderWidth: 2, borderColor: accA(0.35) }]} />
      {bare ? null : <View style={[{ flexDirection: 'row', flexWrap: fill ? 'nowrap' : 'wrap', gap: 10, alignItems: 'center' }, fill && { backgroundColor: 'rgba(10,10,13,0.94)', paddingRight: 8 }]}>
        <HudButton primary={!follow} label={follow ? 'Following' : 'Follow me'} onPress={recentre} />
        <HudButton label="Clear map" onPress={() => clearTrack()} />
        <HudButton label="Tracks folder" trailing="↗" onPress={() => openTracksFolder()} />
        <Body mute small style={fill ? { flexShrink: 1 } : undefined}>{counts.fix ? '' : 'No GPS fix yet. '}Track {counts.track.toLocaleString()} points · {counts.points.toLocaleString()} finds on the map{loraOnMap ? ` · ${loraOnMap} LoRa nodes` : ''} · Wi-Fi lime, Bluetooth cyan, Sub-GHz pink, LoRa amber (ring: no position, where heard){counts.file ? ` · saving to ${counts.file}` : ''}</Body>
      </View>}
    </View>
  );
}

// Privacy mode (privacy.tsx) covers the map.
export function LiveMap(p: React.ComponentProps<typeof LiveMapInner>) {
  return usePrivacy() ? <MapHidden height={p.height} fill={p.fill} /> : <LiveMapInner {...p} />;
}
