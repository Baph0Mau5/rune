// Map tab (desktop/web build): everything captured this session on one big map, coloured by what it
// is, with every capture device beside it: show or hide each one (or only one), and change its
// settings. The GPS sources are in the HUD's left column (map/gps.tsx). Same OpenStreetMap tiles and darkening as the Drive map.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBase } from './base.web';
import { MosaicRoute } from './mosaic.web';
import { Body, Heading, HudButton, Panel } from '../hudkit';
import { MONO, useTheme, accA } from '../ui';
import { subscribeTrack } from '../drive/track';
import { CapKind, CaptureState, clearCaptures, getCaptures, KIND_COLOR, KIND_LABEL, MapCapture, subscribeCaptures } from './captures';
import { DeviceRow, useDevices } from './devices';
import { addWatch, removeWatch, watchKey } from '../alerts/store';
import { useAlerts } from '../alerts/views';
import { MapHidden, deviceName, mac, usePrivacy } from '../privacy';
import { textTip } from '../maptext';
import { addTowerLayer } from './towers.web';
import { useTowersShown } from '../cells/towers';

function useCaptures(): CaptureState {
  const [s, setS] = useState(getCaptures());
  useEffect(() => subscribeCaptures(setS), []);
  return s;
}

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.rune-bigmap .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.85) contrast(.9)}
.rune-bigmap{background:#05070a}.rune-bigmap .leaflet-control-attribution{background:rgba(0,0,0,.6);color:#9aa}
.rune-bigmap .leaflet-control-attribution a{color:#C8FF2E}`;
  document.head.appendChild(s);
}

const ago = (at: number) => { const s = Math.max(0, Math.round((Date.now() - at) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`; };
const tip = (c: MapCapture) => `${KIND_LABEL[c.kind]}: ${c.label} · ${c.rssi > -130 ? `${c.rssi} dBm · ` : ''}${c.detail ? `${c.detail} · ` : ''}by ${c.srcName} · ${c.hits}× · last ${ago(c.last)} ago`;
const ALL: CapKind[] = ['wifi', 'ble', 'subghz', 'lora', 'cell'];

type Filter = { hidden: Set<string>; kinds: Set<CapKind> };
const visible = (c: MapCapture, f: Filter) => !f.hidden.has(c.src) && f.kinds.has(c.kind);

function BigMapInner({ caps, filter, fitKey, onPick }: { caps: CaptureState; filter: Filter; fitKey: number; onPick: (key: string) => void }) {
  const el = useRef<any>(null);
  const pick = useRef(onPick); pick.current = onPick;
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const marks = useRef(new Map<string, { m: L.CircleMarker; lat: number; lon: number; hits: number }>());
  const centred = useRef(false);

  useEffect(() => {
    addStyle();
    const node: HTMLElement = el.current;
    if (!node) return;
    node.classList.add('rune-bigmap');
    const map = L.map(node, { zoomControl: true, attributionControl: true, preferCanvas: true }).setView([20, 0], 2);
    addBase(map);
    const line = new MosaicRoute().addTo(map);   // the drive's route, as on Drive > Live (no fog: this map is about captures)
    const me = L.circleMarker([0, 0], { radius: 7, color: '#000', weight: 2, fillColor: '#ffffff', fillOpacity: 1 });
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const offTowers = addTowerLayer(map, 'map', { control: false });   // its switch is in the bar under the map
    const unsub = subscribeTrack((s) => {
      line.setRoute(s.track.map((p) => [p.lat, p.lon] as [number, number]));
      if (s.fix) {
        me.setLatLng([s.fix.lat, s.fix.lon]);
        if (!map.hasLayer(me)) me.addTo(map);
        if (!centred.current) { centred.current = true; map.setView([s.fix.lat, s.fix.lon], 16); }
      } else if (map.hasLayer(me)) me.remove();
    });
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(node);
    return () => { offTowers(); unsub(); ro.disconnect(); map.remove(); mapRef.current = null; marks.current.clear(); };
  }, []);

  // Draw what passes the filter: add new points, move ones heard stronger elsewhere, drop hidden ones.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const want = new Set<string>();
    for (const c of caps.caps) {
      if (!visible(c, filter)) continue;
      want.add(c.key);
      const ex = marks.current.get(c.key);
      if (!ex) {
        const m = L.circleMarker([c.lat, c.lon], c.kind === 'lora'
          ? { radius: 6, color: '#000', weight: 1, fillColor: KIND_COLOR.lora, fillOpacity: 0.95 }
          : { radius: 4, weight: 0, fillColor: KIND_COLOR[c.kind], fillOpacity: 0.85 }).bindTooltip(textTip(tip(c))).addTo(layer);
        const key = c.key;
        m.on('click', () => pick.current(key));
        marks.current.set(c.key, { m, lat: c.lat, lon: c.lon, hits: c.hits });
      } else if (ex.hits !== c.hits) {
        if (ex.lat !== c.lat || ex.lon !== c.lon) { ex.m.setLatLng([c.lat, c.lon]); ex.lat = c.lat; ex.lon = c.lon; }
        ex.m.setTooltipContent(textTip(tip(c))); ex.hits = c.hits;
      }
    }
    for (const [k, x] of marks.current) if (!want.has(k)) { x.m.remove(); marks.current.delete(k); }
    // Nothing to centre on yet (no GPS fix): show the captures once there are some.
    if (!centred.current && marks.current.size && mapRef.current) {
      centred.current = true;
      mapRef.current.fitBounds(L.latLngBounds([...marks.current.values()].map((x) => [x.lat, x.lon] as [number, number])).pad(0.2), { maxZoom: 17 });
    }
  }, [caps.version, filter]);

  // "Fit": frame everything shown.
  useEffect(() => {
    if (!fitKey || !mapRef.current || !marks.current.size) return;
    mapRef.current.fitBounds(L.latLngBounds([...marks.current.values()].map((x) => [x.lat, x.lon] as [number, number])).pad(0.15), { maxZoom: 18 });
  }, [fitKey]);

  return <View ref={el} style={{ flex: 1, minHeight: 200, width: '100%', borderWidth: 2, borderColor: accA(0.35) }} />;
}

export function MapTab() {
  const t = useTheme();
  const caps = useCaptures();
  const devices = useDevices(caps);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [kinds, setKinds] = useState<Set<CapKind>>(new Set(ALL));
  const [open, setOpen] = useState<string | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const alerts = useAlerts();
  const [towersOn, toggleTowers, towerCount, towersWaiting] = useTowersShown('map');
  const pc = picked ? caps.caps.find((c) => c.key === picked) : undefined;
  const filter = useMemo(() => ({ hidden, kinds }), [hidden, kinds]);
  const shownCount = caps.caps.filter((c) => visible(c, filter)).length;
  const toggle = (src: string) => setHidden((h) => { const n = new Set(h); n.has(src) ? n.delete(src) : n.add(src); return n; });
  const solo = (src: string) => setHidden(new Set(devices.map((d) => d.src).filter((s) => s !== src)));
  const kindToggle = (k: CapKind) => setKinds((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 10 }}>
      <View style={{ flex: 2.2, minWidth: 0, gap: 6 }}>
        <BigMap caps={caps} filter={filter} fitKey={fitKey} onPick={setPicked} />
        {pc ? (
          <View style={[v.bar, { backgroundColor: 'rgba(10,10,13,0.94)', paddingLeft: 8, paddingVertical: 4 }]}>
            <Text style={[v.mono, { color: t.fg, flexShrink: 1 }]} numberOfLines={2}>
              <Text style={{ color: KIND_COLOR[pc.kind] }}>{KIND_LABEL[pc.kind].toUpperCase()} </Text>{deviceName(pc.label)} · {mac(pc.id)} · {pc.rssi} dBm · {pc.hits}× · {pc.srcName}
            </Text>
            {alerts.list.some((w) => w.key === watchKey(pc.kind, pc.id))
              ? <HudButton label="On alert list ✓" onPress={() => removeWatch(watchKey(pc.kind, pc.id))} />
              : <HudButton primary label="Add to alert list" onPress={() => addWatch(pc.kind, pc.id, pc.label)} />}
            <HudButton label="Close" onPress={() => setPicked(null)} />
          </View>
        ) : null}
        <View style={[v.bar, { backgroundColor: 'rgba(10,10,13,0.94)' }]}>
          {ALL.map((k) => (
            <HudButton key={k} primary={kinds.has(k)} label={KIND_LABEL[k]} onPress={() => kindToggle(k)} />
          ))}
          <HudButton primary={towersOn} label={`Towers ${towerCount}`} onPress={toggleTowers} />
          <HudButton label="Fit" onPress={() => setFitKey((n) => n + 1)} />
          <HudButton label="Clear" onPress={() => clearCaptures()} />
          <Text style={[v.mono, { color: t.mute, flexShrink: 1 }]} numberOfLines={2}>
            {`${shownCount.toLocaleString()} of ${caps.caps.length.toLocaleString()} on the map · `}
            {ALL.map((k) => <Text key={k} style={{ color: KIND_COLOR[k] }}>{`${KIND_LABEL[k]} `}</Text>)}
            · each point is where that device heard it strongest; a tower mark is where that cell's tower is{towersWaiting ? ` (${towersWaiting} cells not placed yet: heard from too few places, or only near where you stay)` : ''}
          </Text>
        </View>
      </View>
      {/* minWidth 220: on the uConsole this column is about 235 px wide, and a wider minimum got clipped. */}
      <Panel style={{ flex: 1, minWidth: 220, gap: 8 }}>
        <Heading>{`DEVICES · ${devices.length}`}</Heading>
        <View style={v.bar}>
          <HudButton label="Show all" onPress={() => setHidden(new Set())} />
          <Body mute small>Tick to show a device's captures; "Only" shows just that one.</Body>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {devices.length === 0 ? <Body mute>No capture device yet. Connect boards on War Rig &gt; Rune Link.</Body>
            : devices.map((d) => (
              <DeviceRow key={d.src} d={d} caps={caps} shown={!hidden.has(d.src)} open={open === d.src}
                onToggle={() => toggle(d.src)} onSolo={() => solo(d.src)} onOpen={() => setOpen((o) => (o === d.src ? null : d.src))} />
            ))}
        </ScrollView>
      </Panel>
    </View>
  );
}

const v = StyleSheet.create({
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingRight: 6 },
  mono: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
});

// Privacy mode (privacy.tsx) covers the map.
function BigMap(p: React.ComponentProps<typeof BigMapInner>) {
  return usePrivacy() ? <MapHidden fill /> : <BigMapInner {...p} />;
}
