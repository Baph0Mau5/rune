// SIGINT section: everything past wardrives found, on one map (heat map, routes, Wi-Fi, Bluetooth,
// Sub-GHz, LoRa, ADS-B, cells and the estimated cell towers), each layer switchable, with a search for one signal and every sighting of it.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Cell, Col, Heading, HudButton, Leader, Panel, Screen } from '../hudkit';
import { MONO, MONO_MED, useTheme, accA } from '../ui';
import { OsintMap } from './map';
import { SUS, suspiciousAt } from './suspicious';
import { addWatch, removeWatch, watchKey } from '../alerts/store';
import { useAlerts } from '../alerts/views';
import { getOsint, KIND_COLOR, KIND_LABEL, KINDS, Kind, Layers, loadOsint, osintSupported, OsintState, search, select, sightingsOf, subscribeOsint, toggleLayer } from './store';
import { coords, deviceName, mac } from '../privacy';
import { logDir } from '../logroot';
import { MergePanel } from './merge';
import { getTowers, subscribeTowers, TowerState, useTowersShown } from '../cells/towers';

export function useOsint(): OsintState {
  const [s, setS] = useState(getOsint());
  useEffect(() => subscribeOsint(setS), []);
  return s;
}

const n = (x: number) => x.toLocaleString();
const when = (t: number) => (t ? new Date(t).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'time unknown');

function Chip({ label, count, color, on, onPress }: { label: string; count?: string; color: string; on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="switch" accessibilityState={{ checked: on }}
      style={[v.chip, { borderColor: on ? color : 'rgba(255,255,255,0.15)', backgroundColor: on ? 'rgba(10,10,13,0.94)' : 'rgba(10,10,13,0.6)' }]}>
      <View style={[v.swatch, { backgroundColor: on ? color : 'transparent', borderColor: color }]} />
      <Text style={[v.chipText, { color: on ? t.fg : t.mute }]}>{label}</Text>
      {count != null ? <Text style={[v.chipCount, { color: on ? color : t.mute }]}>{count}</Text> : null}
    </Pressable>
  );
}

function Toolbar({ s }: { s: OsintState }) {
  const t = useTheme();
  const [q, setQ] = useState(s.query);
  const timer = useRef<any>(null);
  const onChange = (x: string) => { setQ(x); clearTimeout(timer.current); timer.current = setTimeout(() => search(x), 250); };
  const [towersOn, toggleTowers, towerCount] = useTowersShown('sigint');
  const layer = (k: keyof Layers, label: string, color: string, count?: number) =>
    <Chip key={k} label={label} color={color} on={s.layers[k]} count={count != null ? n(count) : undefined} onPress={() => { toggleLayer(k); if (s.query) setTimeout(() => search(getOsint().query), 0); }} />;
  return (
    <View style={{ gap: 6 }}>
      <View style={v.chips}>
        {layer('heat', 'Heat map', '#ff2040')}
        {layer('routes', 'Routes', '#ffffff', s.data?.routes.length)}
        {KINDS.map((k) => layer(k, KIND_LABEL[k], KIND_COLOR[k], s.counts[k]))}
        <Chip label="Towers (est.)" color="#ff8a1f" on={towersOn} count={n(towerCount)} onPress={toggleTowers} />
      </View>
      <View style={v.searchRow}>
        <TextInput value={q} onChangeText={onChange} placeholder="Search a signal: MAC / BSSID, SSID, Sub-GHz protocol or ID, LoRa node, cell PCI or ID"
          placeholderTextColor={t.mute} style={[v.search, { color: t.fg, borderColor: s.query ? t.acc : accA(0.35) }]} />
        {q ? <HudButton label="Clear" onPress={() => { onChange(''); search(''); select(null); }} /> : null}
      </View>
    </View>
  );
}

function Results({ s }: { s: OsintState }) {
  const t = useTheme();
  const d = s.data;
  // One row per signal (the matches are sightings): grouped by ID, newest sighting first.
  const groups = useMemo(() => {
    if (!d) return [];
    const by = new Map<string, number[]>();
    for (const i of s.matches) { const k = `${d.kind[i]}|${d.id[i] || d.name[i]}`; (by.get(k) ?? by.set(k, []).get(k)!).push(i); }
    return [...by.values()].map((g) => g.sort((a, b) => d.t[b] - d.t[a])).sort((a, b) => d.t[b[0]] - d.t[a[0]]);
  }, [d, s.matches]);
  return (
    <Panel flex={1.3}>
      <Heading>{s.query ? `SEARCH · ${n(s.matchTotal)}` : 'SEARCH'}</Heading>
      {!s.query ? <Body mute small>Type a MAC address or BSSID (any part of it), a network name, a Sub-GHz protocol or ID, or a LoRa node. Matches get a white ring on the map; pick one to see every place it was seen.</Body>
        : groups.length === 0 ? <Body mute small>Nothing matches in the layers that are switched on.</Body>
        : groups.map((g) => {
          const i = g[0], k = KINDS[d!.kind[i]];
          const sel = s.selected != null && g.includes(s.selected);
          return (
            <Pressable key={`${k}|${d!.id[i]}|${d!.name[i]}`} onPress={() => select(i)} accessibilityRole="button">
              {({ hovered }: any) => (
                <View style={[v.result, { borderColor: sel ? '#ffe000' : hovered ? t.acc : 'rgba(255,255,255,0.08)' }]}>
                  <Text style={[v.line, { color: t.fg }]} numberOfLines={1}><Text style={{ color: KIND_COLOR[k] }}>{KIND_LABEL[k].toUpperCase()} </Text>{d!.name[i] || '<no name>'}</Text>
                  <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>{d!.id[i] || '—'} · {g.length}× · last {when(d!.t[i])}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      {s.query && groups.length ? <Body mute small>{n(s.matchTotal)} sightings of {n(groups.length)}{s.matchTotal > s.matches.length ? '+' : ''} signals.</Body> : null}
      {s.matchTotal > s.matches.length ? <Body mute small>Showing the first {n(s.matches.length)} sightings: make the search narrower for the rest.</Body> : null}
    </Panel>
  );
}

// Label over value: the right column is narrow, and names, MACs and dates must not be cut off.
function Field({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 0 }}>
      <Text style={[v.fieldLabel, { color: t.mute }]}>{label.toUpperCase()}</Text>
      <Text style={[v.fieldValue, { color: t.fg }]} selectable>{value}</Text>
    </View>
  );
}

export function Selected({ s }: { s: OsintState }) {
  const d = s.data, i = s.selected;
  const alerts = useAlerts();
  const all = useMemo(() => (d && i != null ? sightingsOf(i) : []), [d, i]);
  if (!d || i == null) {
    return <Panel><Heading>SELECTED</Heading><Body mute small>Click a dot on the map, or a search result, to see that signal's details and every sighting of it.</Body></Panel>;
  }
  const k: Kind = KINDS[d.kind[i]];
  const times = all.map((j) => d.t[j]).filter(Boolean).sort((a, b) => a - b);
  const best = all.reduce((b, j) => (d.rssi[j] > d.rssi[b] ? j : b), all[0] ?? i);
  const srcs = [...new Set(all.map((j) => d.sources[d.src[j]]?.label ?? '?'))];
  const sus = suspiciousAt(d, i);
  const watched = (k === 'wifi' || k === 'ble') && alerts.list.some((w) => w.key === watchKey(k, d.id[i]));
  return (
    <Panel>
      <Heading>{`SELECTED · ${KIND_LABEL[k].toUpperCase()}`}</Heading>
      <Field label="Name" value={d.name[i] ? deviceName(d.name[i]) : '—'} />
      <Field label="ID" value={d.id[i] ? mac(d.id[i]) : '—'} />
      <Field label="Details" value={d.extra[i] || '—'} />
      <Field label="Sightings" value={n(all.length)} />
      <Field label="First seen" value={times.length ? when(times[0]) : '—'} />
      <Field label="Last seen" value={times.length ? when(times[times.length - 1]) : '—'} />
      <Field label="Strongest" value={`${d.rssi[best]} dBm`} />
      <Field label="This one" value={`${coords(d.lat[i], d.lon[i])} · ${d.rssi[i]} dBm · ${when(d.t[i])}`} />
      {sus ? <Field label="Suspicious" value={`${SUS[sus.type].label}: ${sus.vendor} (${sus.why}, ${sus.conf} confidence)`} /> : null}
      <Body mute small>From {srcs.slice(0, 4).join(', ')}{srcs.length > 4 ? ` and ${srcs.length - 4} more` : ''}. Every sighting has a yellow ring on the map.</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <HudButton label="Strongest" onPress={() => select(best)} />
        {k === 'wifi' || k === 'ble' ? (watched
          ? <HudButton label="On alert list ✓" onPress={() => removeWatch(watchKey(k, d.id[i]))} />
          : <HudButton primary label="Add to alert list" onPress={() => addWatch(k, d.id[i], d.name[i] || d.id[i], sus ? `${SUS[sus.type].label}: ${sus.vendor}` : '')} />) : null}
        <HudButton label="Done" onPress={() => select(null)} />
      </View>
    </Panel>
  );
}

/** SIGINT > Map. */
export function OsintView() {
  const s = useOsint();
  useEffect(() => { if (!s.data && !s.loading) loadOsint(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sightings = useMemo(() => (s.data && s.selected != null ? sightingsOf(s.selected) : []), [s.data, s.selected]);
  if (!osintSupported()) return <Panel><Heading>SIGINT</Heading><Body>The SIGINT map reads the master log on this computer: it works in the desktop app.</Body></Panel>;
  return (
    <Screen>
      <Cell flex={3}>
        <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
          <Toolbar s={s} />
          {s.error ? <Body bad small>Could not read the logs: {s.error}</Body> : null}
          {s.loading && !s.data ? <Body small>Reading the master log and the other wardrive logs…</Body> : null}
          {s.data && !s.data.master ? <Body bad small>No master log found (master-log/master.csv): showing Rune's own logs only. See SIGINT &gt; Sources.</Body> : null}
          <OsintMap data={s.data} layers={s.layers} matches={s.matches} selected={s.selected} sightings={sightings} onSelect={select} />
        </View>
      </Cell>
      <Col>
        <Results s={s} />
        <Selected s={s} />
      </Col>
    </Screen>
  );
}

// "12 placed (3 from OpenCelliD) · 40 waiting · OpenCelliD off"
function towerText(t: TowerState) {
  const known = t.towers.filter((x) => x.method === 'known').length;
  const db = !t.lookup.enabled ? 'OpenCelliD off (Settings > API Keys)' : t.lookup.error ? `OpenCelliD: ${t.lookup.error}` : t.lookup.pending ? `OpenCelliD: ${t.lookup.pending} to look up` : 'OpenCelliD on';
  return `${n(t.towers.length)} placed${known ? ` (${n(known)} from OpenCelliD)` : ''} · ${n(t.hidden)} waiting for more driving · ${db}`;
}

/** SIGINT > Sources: what the map was built from. */
export function OsintSourcesView() {
  const t = useTheme();
  const s = useOsint();
  const d = s.data;
  const [towers, setTowers] = useState<TowerState>(getTowers());
  useEffect(() => subscribeTowers(setTowers), []);
  useEffect(() => { if (!d && !s.loading) loadOsint(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => {
    const g: Record<string, { files: number; rows: number }> = {};
    for (const x of d?.sources ?? []) { const k = x.label.split(' ')[0] === 'master' ? 'Master log' : x.label.startsWith('Rune drive') ? 'Rune drive logs' : x.label.startsWith('Sub-GHz') ? 'Sub-GHz logs' : x.label.startsWith('track') ? 'Tracks (routes)' : x.label.startsWith('ADS-B') ? 'ADS-B log' : x.label.startsWith('cells') ? 'Cell logs' : 'LoRa nodes'; g[k] = { files: (g[k]?.files ?? 0) + 1, rows: (g[k]?.rows ?? 0) + x.rows }; }
    return g;
  }, [d]);
  return (
    <Screen>
      <Panel>
        <Heading>SOURCES</Heading>
        <Body small>The map is built from the master log of past wardrives (and its rows still waiting to upload), Rune's own drive logs that are not merged yet, the Sub-GHz logs (Rune's and the ones pulled off Flippers), saved tracks, and LoRa nodes this computer's radio heard. Aircraft come from the ADS-B log (adsb.csv beside the master log) that War Rig &gt; ADS-B writes. Cells come from Rune's cell logs (Documents/Rune/cells); a tower mark is OpenCelliD's position for that cell when an OpenCelliD key is set, else worked out from where the cell was heard and how strongly. Rune never puts a tower near a place you stay (home, work), and waits until a cell was heard from enough places. Routes are the saved tracks plus the path the logged rows trace in time order.</Body>
        <Leader label="Master log" value={d?.master ?? (s.loading ? 'reading…' : 'not found')} />
        <Leader label="Read" value={d ? when(d.loadedAt) : '—'} />
        <Leader label="Cell towers" value={towerText(towers)} />
        {Object.entries(groups).map(([k, x]) => <Leader key={k} label={k} value={`${n(x.rows)} rows · ${x.files} file${x.files === 1 ? '' : 's'}`} />)}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
          <HudButton primary label={s.loading ? 'Reading…' : 'Reload'} disabled={s.loading} onPress={() => loadOsint()} />
        </View>
        <Body mute small>Somewhere else? Start Rune with RUNE_MASTER_LOG set to the folder that holds master.csv. Rune also looks in ~/Work/sigil/master-log, {logDir('master-log')} and the SIGIL drive.</Body>
      </Panel>
      <MergePanel />
      <Panel flex={1.4}>
        <Heading>{`FILES · ${d?.sources.length ?? 0}`}</Heading>
        {(d?.sources ?? []).map((x, i) => (
          <Text key={i} style={[v.line, { color: x.rows ? t.fg : t.mute }]} numberOfLines={1}>{String(n(x.rows)).padStart(8)}  {x.label}</Text>
        ))}
      </Panel>
    </Screen>
  );
}

const v = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4 },
  swatch: { width: 10, height: 10, borderWidth: 1.5 },
  chipText: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 0.6 },
  chipCount: { fontFamily: MONO_MED, fontSize: 12, fontVariant: ['tabular-nums'] },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  search: { flex: 1, fontFamily: MONO, fontSize: 14, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: 'rgba(10,10,13,0.94)' },
  result: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, marginBottom: 4, backgroundColor: 'rgba(0,0,0,0.3)' },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
  fieldLabel: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 0.8 },
  fieldValue: { fontFamily: MONO, fontSize: 13, lineHeight: 18 },
});
