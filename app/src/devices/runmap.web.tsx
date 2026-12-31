// Drive > History: one run on a map (desktop/web). The route the run drove and every capture it
// kept, coloured by kind and switchable. Runs saved before runs kept their own route use the saved
// tracks for the run's time instead (desktop main.js run-track), and have no captures.
// The base map comes from OpenFreeMap (map/base.web.ts), so that server sees which area the map shows.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBase } from '../map/base.web';
import { MosaicRoute } from '../map/mosaic.web';
import { Body } from '../hudkit';
import { MONO_MED, useTheme, accA } from '../ui';
import { CapKind, KIND_COLOR, KIND_LABEL } from '../map/captures';
import { loadRunData } from './runs';
import type { Run, RunCapture } from './runs';
import { MapHidden, usePrivacy } from '../privacy';
import { addTowerLayer, TOWER_COLOR } from '../map/towers.web';
import { useTowersShown } from '../cells/towers';
import { textTip } from '../maptext';

const KINDS: CapKind[] = ['wifi', 'ble', 'subghz', 'lora', 'cell'];
const ROUTE = '#C8FF2E';   // the mosaic's one-pass colour

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.run-map .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.7) contrast(.9) saturate(.5)}
.run-map{background:#05070a}.run-map .leaflet-control-attribution{background:rgba(0,0,0,.6);color:#9aa}.run-map .leaflet-control-attribution a{color:#C8FF2E}`;
  document.head.appendChild(s);
}

const tip = (c: RunCapture) => `${KIND_LABEL[c.k]}: ${c.n || c.id}${c.n && c.n !== c.id ? ` · ${c.id}` : ''} · ${c.r} dBm · ${c.h}× · ${c.s}`;

function RunMapInner({ run, fill }: { run: Run; fill?: boolean }) {
  const t = useTheme();
  const el = useRef<any>(null);
  const r = useRef<any>({});
  const [route, setRoute] = useState<number[] | null>(run.route ?? null);
  const [from, setFrom] = useState<'run' | 'tracks' | null>(run.route?.length ? 'run' : null);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [towersOn, toggleTowers, towerCount] = useTowersShown('run');
  const caps = useMemo(() => Object.values(run.captures ?? {}), [run]);
  const counts = useMemo(() => { const n: Record<string, number> = {}; for (const c of caps) n[c.k] = (n[c.k] ?? 0) + 1; return n; }, [caps]);

  // The route: the run's own, else the saved tracks for its time.
  useEffect(() => {
    if (run.route?.length) { setRoute(run.route); setFrom('run'); return; }
    setRoute(null); setFrom(null);
    const d = (window as any).runeDesktop;
    if (!d?.runTrack) return;
    let live = true;
    d.runTrack(run.started, run.ended ?? Date.now()).then((x: number[]) => { if (live) { setRoute(x); setFrom('tracks'); } }).catch(() => {});
    return () => { live = false; };
  }, [run]);

  useEffect(() => {
    addStyle();
    const node: HTMLElement = el.current;
    if (!node) return;
    node.classList.add('run-map');
    const map = L.map(node, { preferCanvas: true }).setView([20, 0], 2);
    addBase(map);
    const canvas = L.canvas({ padding: 0.3 });
    const mosaic = new MosaicRoute({ fog: true }).addTo(map);
    const line = L.layerGroup().addTo(map);
    const dots = L.layerGroup().addTo(map);
    r.current = { map, canvas, line, dots, mosaic, fitted: null };
    const offTowers = addTowerLayer(map, 'run', { control: false });   // its switch is in the chips above
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(node);
    return () => { offTowers(); ro.disconnect(); map.remove(); };
  }, []);

  useEffect(() => {
    const { map, canvas, line, dots, mosaic } = r.current;
    if (!map) return;
    line.clearLayers(); dots.clearLayers();
    const ll: [number, number][] = [];
    if (route) for (let i = 0; i < route.length; i += 3) ll.push([route[i], route[i + 1]]);
    mosaic.setRoute(ll.length > 1 ? ll : []);
    if (ll.length > 1) {
      L.circleMarker(ll[0], { renderer: canvas, radius: 6, color: '#000', weight: 2, fillColor: '#C8FF2E', fillOpacity: 1 }).bindTooltip('Start').addTo(line);
      L.circleMarker(ll[ll.length - 1], { renderer: canvas, radius: 6, color: '#000', weight: 2, fillColor: '#ff246e', fillOpacity: 1 }).bindTooltip('End').addTo(line);
    }
    const pts: [number, number][] = [...ll];
    for (const c of caps) {
      if (off[c.k]) continue;
      L.circleMarker([c.lat, c.lon], { renderer: canvas, radius: 3.5, weight: 0, fillColor: KIND_COLOR[c.k], fillOpacity: 0.85 }).bindTooltip(textTip(tip(c))).addTo(dots);
      if (!ll.length) pts.push([c.lat, c.lon]);
    }
    // Frame the run once per run.
    if (pts.length && r.current.fitted !== run.id) { r.current.fitted = run.id; map.fitBounds(L.latLngBounds(pts).pad(0.08)); }
  }, [route, caps, off, run.id]);

  const none = route != null && route.length < 6 && !caps.length;
  return (
    <View style={fill ? { flex: 1, minHeight: 0, gap: 6 } : { gap: 6 }}>
      <View style={m.chips}>
        <View style={[m.chip, { borderColor: ROUTE }]}><View style={[m.swatch, { backgroundColor: ROUTE, borderColor: ROUTE }]} />
          <Text style={[m.chipText, { color: t.fg }]}>{from === 'tracks' ? 'Route (from tracks)' : 'Route'}</Text></View>
        {KINDS.filter((k) => counts[k]).map((k) => (
          <Pressable key={k} onPress={() => setOff({ ...off, [k]: !off[k] })} accessibilityRole="switch" accessibilityState={{ checked: !off[k] }}
            style={[m.chip, { borderColor: off[k] ? 'rgba(255,255,255,0.15)' : KIND_COLOR[k] }]}>
            <View style={[m.swatch, { backgroundColor: off[k] ? 'transparent' : KIND_COLOR[k], borderColor: KIND_COLOR[k] }]} />
            <Text style={[m.chipText, { color: off[k] ? t.mute : t.fg }]}>{KIND_LABEL[k]}</Text>
            <Text style={[m.chipText, { color: off[k] ? t.mute : KIND_COLOR[k] }]}>{counts[k].toLocaleString()}</Text>
          </Pressable>
        ))}
        <Pressable onPress={toggleTowers} accessibilityRole="switch" accessibilityState={{ checked: towersOn }}
          style={[m.chip, { borderColor: towersOn ? TOWER_COLOR : 'rgba(255,255,255,0.15)' }]}>
          <View style={[m.swatch, { backgroundColor: towersOn ? TOWER_COLOR : 'transparent', borderColor: TOWER_COLOR }]} />
          <Text style={[m.chipText, { color: towersOn ? t.fg : t.mute }]}>Towers (est.)</Text>
          <Text style={[m.chipText, { color: towersOn ? TOWER_COLOR : t.mute }]}>{towerCount.toLocaleString()}</Text>
        </Pressable>
      </View>
      <View ref={el} style={[fill ? { flex: 1, minHeight: 200 } : { height: 320 }, { width: '100%', borderWidth: 2, borderColor: accA(0.35) }]} />
      {none ? <Body mute small>No GPS route was recorded for this run.</Body>
        : from === 'tracks' ? <Body mute small>This run was saved before runs kept their own route and captures: the route comes from the saved tracks.</Body> : null}
    </View>
  );
}

const m = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: 'rgba(10,10,13,0.94)' },
  swatch: { width: 10, height: 10, borderWidth: 1.5 },
  chipText: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 0.4 },
});

// Privacy mode (privacy.tsx) covers the map.
// Past runs keep only their summary in memory: the route and captures are read when the map opens.
function RunMapLoaded(p: React.ComponentProps<typeof RunMapInner>) {
  const [full, setFull] = useState<Run | null>(null);
  useEffect(() => {
    let live = true;
    setFull(null);
    loadRunData(p.run).then((r) => { if (live) setFull(r); });
    return () => { live = false; };
  }, [p.run]);
  return full ? <RunMapInner {...p} run={full} /> : <Body mute small>Loading this run's map…</Body>;
}
export function RunMap(p: React.ComponentProps<typeof RunMapInner>) {
  return usePrivacy() ? <MapHidden fill={p.fill} /> : <RunMapLoaded {...p} />;
}
