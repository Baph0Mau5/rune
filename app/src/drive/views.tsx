// Drive section: everything a drive captures, from every connected radio, plus the live map.
import { isCellBoard, isHvnt3rBoard, isScopeBoard } from '../boards/scope';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Body, Heading, HudButton, Panel } from '../hudkit';
import { MONO, MONO_MED, useTheme, accA } from '../ui';
import { bestFix, connected, LOCAL_GPS_NAME, startDrive, stopDrive, subghzCommand } from '../boards/link';
import { useCapture } from '../local/views';
import { captureRunning, runCapture } from '../local/capture';
import { useLora } from '../lora/views';
import { loraLive, runLora } from '../lora/store';
import { DriveView, useLink } from '../boards/views';
import { gpsState, searchingBoard } from '../boards/gpstext';
import { useSubGhz } from '../subghz/views';
import { LiveMap } from './map';
import { NextTurn } from '../nav/directions';
import { getStreets, subscribeStreets } from '../streets/store';
import { startTrack } from './track';
import { LastRunCard } from '../devices/views';
import { useRadios } from '../radios/views';
import { useAdsb } from '../adsb/views';
import { adsbSupported, altText, label as acLabel, runAdsb, typeText } from '../adsb/store';
import type { Aircraft } from '../adsb/store';
import { FeedState, getFeed, subscribeFeed } from './feed';
import type { BoardLive } from '../boards/types';
import type { SubGhzFind } from '../subghz/store';
import { useCells } from '../cells/views';
import { operatorOf } from '../cells/store';
import type { CellSighting } from '../cells/store';
import { useBoardLora } from '../lora/views';
import { loraBoards, NET_LABEL } from '../lora/boards';
import type { BoardLoraPkt } from '../lora/boards';
import { speed, useUnits } from '../units';
import { coords, macTail, ssid } from '../privacy';

function useFeed(): FeedState {
  const [s, setS] = useState(getFeed());
  useEffect(() => subscribeFeed(setS), []);
  return s;
}

const ago = (at: number) => { const s = Math.max(0, Math.round((Date.now() - at) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`; };

// One of the windows along the bottom of Drive > Live: a title bar and a body that scrolls on its own.
function Win({ title, count, flex, children }: { title: string; count?: string; flex: number; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={[v.win, { flex, borderColor: accA(0.3), backgroundColor: t.glass }]}>
      <View style={[v.winHead, { backgroundColor: accA(0.12) }]}>
        <Text style={[v.winTitle, { color: t.acc2 }]} numberOfLines={1}>{title}</Text>
        {count ? <Text style={[v.winCount, { color: t.fg }]} numberOfLines={1}>{count}</Text> : null}
      </View>
      {children}
    </View>
  );
}

// A list that updates live, newest first. Scrolled away from the top it holds still (rows arriving
// above would push what you are reading away) and offers a jump back to the newest.
function LiveList<T>({ items, keyOf, row, empty }: { items: T[]; keyOf: (x: T) => string; row: (x: T) => React.ReactNode; empty: string }) {
  const t = useTheme();
  const sv = useRef<any>(null);
  const [held, setHeld] = useState<T[] | null>(null);
  const shown = held ?? items;
  const fresh = held ? items.filter((x) => !held.some((h) => keyOf(h) === keyOf(x))).length : 0;
  const top = () => { setHeld(null); sv.current?.scrollTo({ y: 0, animated: false }); };
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView ref={sv} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 4 }} scrollEventThrottle={100}
        onScroll={(e) => { const y = e.nativeEvent.contentOffset.y; if (y > 8 && !held) setHeld(items); else if (y <= 2 && held) setHeld(null); }}>
        {shown.length === 0 ? <Text style={[v.line, { color: t.mute }]}>{empty}</Text> : shown.map((x) => <View key={keyOf(x)}>{row(x)}</View>)}
      </ScrollView>
      {held ? (
        <Pressable onPress={top} style={[v.jump, { backgroundColor: t.acc }]} accessibilityRole="button">
          <Text style={[v.jumpText, { color: '#000' }]}>{fresh ? `${fresh} new ↑` : 'live ↑'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// A small window per connected device: what it is, whether it runs, what it has seen.
function DeviceCard({ b }: { b: BoardLive }) {
  const t = useTheme();
  const kind = b.kind === 'flipper' ? 'Flipper' : b.kind === 'biscuit' ? 'Biscuit' : b.kind === 'usb' ? 'USB' : b.kind === 'dragon' ? 'Dragon' : 'Sigil';
  const g = gpsState(b, Date.now());
  const gps = g.state === 'fix' ? `GPS ${g.sats} sats` : g.state === 'searching' ? `GPS searching · ${g.view} in view` : null;
  const counts = b.kind === 'biscuit' ? b.bcount : b.stat;
  // sigil-scope (LTE cells): its cells, region and crystal instead of Wi-Fi/BT counts it doesn't have.
  const sc = String(b.info?.fw ?? '').startsWith('sigil-scope/') ? scopeStat(b) : undefined;
  if (String(b.info?.fw ?? '').startsWith('sigil-scope/')) return (
    <View style={[v.card, { borderColor: b.run ? t.acc : 'rgba(255,255,255,0.12)' }]}>
      <View style={v.cardHead}>
        <View style={[v.dot, { backgroundColor: b.run ? t.acc : t.mute }]} />
        <Text style={[v.cardName, { color: t.fg }]} numberOfLines={1}>{b.name}</Text>
      </View>
      <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>Cell scanner · {kind} · {b.run ? 'running' : 'stopped'} · up {dur(sc?.up)}</Text>
      <Text style={[v.line, { color: t.fg }]} numberOfLines={1}>Cells {(sc?.cells ?? 0).toLocaleString()} · {sc?.carriers ?? 0} carriers</Text>
      <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>{b.region ? (b.region.all ? 'all bands' : `${b.region.region} · b${b.region.bands.join(',')}`) : 'region ?'}</Text>
      <Text style={[v.line, { color: sc?.xtal === 'measured' ? t.acc : t.mute }]} numberOfLines={1}>crystal {sc?.xtal ?? '?'}{sc?.log ? ` · log ${sc.log}` : ''}</Text>
      {gps ? <Text style={[v.line, { color: g.state === 'fix' ? t.acc : t.mute }]} numberOfLines={1}>{gps}</Text> : null}
    </View>
  );
  return (
    <View style={[v.card, { borderColor: b.run ? t.acc : 'rgba(255,255,255,0.12)' }]}>
      <View style={v.cardHead}>
        <View style={[v.dot, { backgroundColor: b.run ? t.acc : t.mute }]} />
        <Text style={[v.cardName, { color: t.fg }]} numberOfLines={1}>{b.name}</Text>
      </View>
      <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>{kind} · {b.run ? 'running' : 'stopped'}{b.batt?.present && b.batt.pct != null ? ` · ${b.batt.pct}%` : ''}</Text>
      {counts ? <Text style={[v.line, { color: t.fg }]} numberOfLines={1}>Wi-Fi {counts.wifi.toLocaleString()} · BT {counts.ble.toLocaleString()}</Text> : null}
      {b.rate ? <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>Wi-Fi {Math.round(b.rate.wifi).toLocaleString()}/min · BT {Math.round(b.rate.ble).toLocaleString()}/min</Text> : null}
      {gps ? <Text style={[v.line, { color: g.state === 'fix' ? t.acc : t.mute }]} numberOfLines={1}>{gps}</Text> : null}
    </View>
  );
}

const apRow = (t: ReturnType<typeof useTheme>) => (a: FeedState['aps'][number]) => (
  <Text style={[v.line, { color: Date.now() - a.last < 5000 ? t.fg : t.mute }]} numberOfLines={1}>
    {String(a.rssi).padStart(4)} ch{String(a.ch).padEnd(3)} {a.ssid ? ssid(a.ssid) : '<hidden>'}  <Text style={{ color: t.mute }}>{macTail(a.bssid.slice(-8))} · {a.from} · {ago(a.last)}</Text>
  </Text>
);
const acRow = (t: ReturnType<typeof useTheme>) => (a: Aircraft) => (
  <Text style={[v.line, { color: a.lat != null ? t.fg : t.mute }]} numberOfLines={1}>
    {acLabel(a)} <Text style={{ color: t.mute }}>{typeText(a)} · {altText(a)}{a.gs != null ? ` · ${Math.round(a.gs)} kt` : ''} · {ago(a.seenAt)}</Text>
  </Text>
);
const loraRow = (t: ReturnType<typeof useTheme>) => (p: BoardLoraPkt) => (
  <Text style={[v.line, { color: Date.now() - p.at < 60000 ? t.fg : t.mute }]} numberOfLines={1}>
    {String(p.rssi).padStart(4)} {NET_LABEL[p.net]} {p.name} <Text style={{ color: t.mute }}>{p.what}{p.info && p.what === 'TEXT' ? ` "${p.info}"` : ''} · {p.from} · {ago(p.at)}</Text>
  </Text>
);
// LTE cells from sigil-scope boards: bright once the cell gave its operator (SIB1).
const cellRow = (t: ReturnType<typeof useTheme>) => (c: CellSighting) => (
  <Text style={[v.line, { color: operatorOf(c) ? t.fg : t.mute }]} numberOfLines={1}>
    {c.mhz.toFixed(1)} b{c.band} PCI {c.pci} {operatorOf(c) || 'no SIB1'}{c.ci != null ? ` cell ${c.ci}` : ''}  <Text style={{ color: t.mute }}>SNR {c.snr.toFixed(1)} · {c.from} · {ago(c.at)}{c.lat == null ? ' · no position' : ''}</Text>
  </Text>
);
// Window counts stay short: a narrow window cut "7,312" to "7…".
const compact = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : n.toLocaleString());
type ScopeStat = { up?: number; scan_mhz?: number; full?: number; full_s?: number; track?: number; track_s?: number; chunks?: number; cells?: number; carriers?: number; xtal?: string; log?: string };
const scopeStat = (b: BoardLive) => b.stat as unknown as ScopeStat | undefined;
const dur = (s?: number) => (s == null ? '?' : s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : s >= 60 ? `${Math.floor(s / 60)}m` : `${s}s`);
/** One line per sigil-scope board: where its sweep is, so an empty CELLS window still shows it working. */
function ScopeProgress({ live }: { live: BoardLive[] }) {
  const t = useTheme();
  const list = live.filter(isScopeBoard);
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 4, gap: 2 }}>
      {list.map((b) => { const s = scopeStat(b); return (
        <Text key={b.address} style={[v.line, { color: t.mute }]} numberOfLines={2}>
          {`${b.name.replace(/ via USB$/, '')}: ${b.run ? `${s?.track ? 'tracking' : 'sweeping'} ${s?.scan_mhz ? `${s.scan_mhz.toFixed(1)} MHz` : '…'}` : 'stopped'} · ${s?.full ?? 0} sweeps${s?.full_s ? ` (${dur(s.full_s)})` : ''}${s?.track ? ` · ${s.track} track passes` : ''} · up ${dur(s?.up)}`}
        </Text>); })}
      <Text style={[v.line, { color: t.mute }]}>No cells heard yet: a sweep of every band takes a few minutes, and cells need a tower within a few km.</Text>
    </View>
  );
}
const scopes = (live: BoardLive[]) => live.filter(isCellBoard).length;
const subRow = (t: ReturnType<typeof useTheme>) => (f: SubGhzFind) => (
  <Text style={[v.line, { color: f.kind === 'tpms' || f.kind === 'weather' ? t.fg : t.mute }]} numberOfLines={1}>
    {f.mhz.toFixed(2)} {f.kind.toUpperCase()} {f.proto} {f.id}  <Text style={{ color: t.mute }}>{f.rssi} dBm · {ago(f.at)}</Text>
  </Text>
);

/** Desktop Drive > Live: one screen, no page scrolling. Controls, the map as big as it gets, and a
 *  row of windows (each device, access points, ADS-B, Sub-GHz) that scroll on their own. */
function LiveScreen({ bar, startAll, stopAll, canStart, anyRun }: { bar: React.ReactNode; startAll: () => void; stopAll: () => void; canStart: boolean; anyRun: boolean }) {
  const t = useTheme();
  const l = useLink();
  const g = useSubGhz();
  const feed = useFeed();
  const radios = useRadios();
  const adsb = useAdsb();
  const bl = useBoardLora();
  const cells = useCells();
  const { height } = useWindowDimensions();
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 2000); return () => clearInterval(i); }, []); // "ago" columns
  const live = connected(l);
  // Short screens (the uConsole is 576 px tall at 1.25 scale): smaller windows, the map keeps the rest.
  const short = height < 600;
  const strip = Math.round(Math.min(330, Math.max(short ? 120 : 180, height * 0.3)));
  const sdr = radios?.sdr ?? [];
  const recent = g.recent;
  return (
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
      <View style={v.bar}>
        <HudButton primary label="Start everything" trailing="▶" disabled={!canStart} onPress={startAll} />
        <HudButton danger label="Stop" disabled={!anyRun} onPress={stopAll} />
        <View style={{ flex: 1, flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>{bar}</View>
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        <LiveMap fill bare={short} />
        <LiveDirections />
      </View>
      <View style={{ height: strip, flexDirection: 'row', gap: 8 }}>
        <Win title="DEVICES" count={String(live.length)} flex={2}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={v.cards}>
            {live.length === 0 ? <Text style={[v.line, { color: t.mute, padding: 4 }]}>No device connected. Pair and connect them on War Rig &gt; Rune Link.</Text>
              : live.map((b) => <DeviceCard key={b.address} b={b} />)}
          </ScrollView>
        </Win>
        <Win title="ACCESS POINTS" count={compact(feed.total)} flex={1.6}>
          <LiveList items={feed.aps} keyOf={(a) => a.bssid} row={apRow(t)} empty="None yet. Networks from every board, Biscuit and this PC, newest first." />
        </Win>
        <Win title="ADS-B" count={adsb.status?.running ? String(adsb.aircraft.length) : sdr.length ? `${sdr.length} SDR` : '—'} flex={1.2}>
          {adsb.status?.running || adsb.aircraft.length
            ? <LiveList items={adsb.aircraft} keyOf={(a) => a.hex} row={acRow(t)} empty="Listening on 1090 MHz…" />
            : <View style={{ padding: 8, gap: 4 }}>
                <Text style={[v.line, { color: t.mute }]}>{sdr.length ? `${sdr.map((d) => d.name).join(', ')}: press Start everything, or Start on War Rig > ADS-B.` : 'No SDR connected.'}</Text>
              </View>}
        </Win>
        <Win title="SUB-GHZ" count={(g.total - (g.counts.activity ?? 0)).toLocaleString()} flex={1.4}>
          <LiveList items={recent} keyOf={(f) => `${f.at}-${f.proto}-${f.id}-${f.mhz}`} row={subRow(t)} empty="Nothing decoded yet." />
        </Win>
        <Win title="CELLS" count={scopes(live) || cells.unique ? compact(cells.unique) : '—'} flex={1.4}>
          {cells.recent.length === 0 && scopes(live) ? <ScopeProgress live={live} />
            : <LiveList items={cells.recent} keyOf={(c) => `${c.at}-${c.mhz}-${c.pci}`} row={cellRow(t)} empty="No sigil-scope board connected." />}
        </Win>
        <Win title="LORA" count={bl.nodes.length ? `${bl.nodes.length} nodes` : loraBoards(bl).length ? 'listening' : '—'} flex={1.3}>
          <LiveList items={bl.recent} keyOf={(p) => `${p.at}-${p.key}`} row={loraRow(t)} empty={loraBoards(bl).length ? 'Listening. Packets show here as nodes are heard.' : 'No LoRa board connected.'} />
        </Win>
      </View>
    </View>
  );
}

// The route planned in Drive > Streets, when it is on the Live map: its next turn, over the map.
function LiveDirections() {
  const [st, setSt] = useState(getStreets());
  useEffect(() => subscribeStreets(setSt), []);
  const p = st.onLive ? st.plan : null;
  if (!p?.steps?.length) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 8, left: 54, width: 340, maxWidth: '60%' }}>
      <NextTurn line={p.line} steps={p.steps} compact />
    </View>
  );
}

function Tile({ label, value, sub, on }: { label: string; value: string; sub: string; on?: boolean }) {
  const t = useTheme();
  return (
    <View style={[v.tile, { borderColor: on ? t.acc : 'rgba(255,255,255,0.08)' }]}>
      <Text style={[v.label, { color: t.mute }]}>{label}</Text>
      <Text style={[v.value, { color: t.fg }]} numberOfLines={1}>{value}</Text>
      <Text style={[v.label, { color: on ? t.acc : t.mute }]} numberOfLines={2}>{sub}</Text>
    </View>
  );
}

export function DriveLive() {
  useUnits();
  const t = useTheme();
  const { width } = useWindowDimensions();
  const l = useLink();
  const g = useSubGhz();
  useEffect(() => { startTrack(); }, []);
  const live = connected(l);
  const flippers = live.filter((b) => b.kind === 'flipper');
  const radios = live.filter((b) => b.stat);
  const running = live.filter((b) => b.run);
  const sum = (k: 'wifi' | 'ble') => radios.reduce((a, b) => a + (b.stat?.[k] ?? 0), 0);
  const rate = (k: 'wifi' | 'ble') => live.reduce((a, b) => a + (b.rate?.[k] ?? 0), 0);
  const scanning = Object.values(g.sources).filter((s) => s.run && flippers.some((f) => f.address === s.address));
  const finds = g.total - (g.counts.activity ?? 0);
  const fix = bestFix();
  const fixBoard = fix ? live.find((b) => b.name === fix.from) : undefined;
  const search = fix ? null : searchingBoard(live, Date.now());
  const cap = useCapture();
  const lora = useLora();
  const bl = useBoardLora();
  const loraN = bl.nodes.length + (loraLive(lora) ? lora.status!.node_count : 0);
  const loraOnAny = loraLive(lora) || loraBoards(bl).length > 0;
  const capOn = captureRunning(cap);
  const loraOn = lora.active === 'active' || lora.active === 'activating';
  const pcRadios = cap.supported; // this computer's own Wi-Fi / SDR (desktop build)
  const cellSt = useCells();
  const ad = useAdsb();
  const adsbOn = !!ad.status?.running;
  const adsbReady = !!ad.status?.installed && (ad.status?.present ?? []).some((p) => p.kind !== 'portapack');
  // Start everything asks the desktop side for LoRa and ADS-B whenever they could be there: the
  // page's copy of the SDR list is read once at launch (an RTL-SDR whose rail came up later was
  // missing, so ADS-B was skipped) and LoRa's install state is unknown until the first poll.
  // The desktop side checks for itself and reports what it could not start.
  const adsbMaybe = adsbSupported() && ad.status?.installed !== false;
  const loraMaybe = lora.supported && lora.installed !== false;
  const anyRun = running.length > 0 || scanning.length > 0 || capOn || loraOn || adsbOn;

  const startAll = () => {
    live.forEach((b) => startDrive(b.address)); flippers.forEach((b) => subghzCommand(b.address, 'start'));
    if (pcRadios && !capOn) runCapture(true);
    if (loraMaybe && !loraOn) runLora(true);
    if (adsbMaybe && !adsbOn && !ad.busy) runAdsb(true);
  };
  const stopAll = () => {
    live.forEach((b) => stopDrive(b.address)); flippers.forEach((b) => subghzCommand(b.address, 'stop'));
    if (capOn) runCapture(false);
    if (loraOn) runLora(false);
    if (adsbOn) runAdsb(false);
  };

  if (width >= 700) { // desktop windows, including one tiled at half a screen (the HUD gives it the space)
    const chip = (label: string, value: string, on: boolean) => (
      <View key={label} style={[v.chip, { borderColor: on ? t.accLine : 'rgba(255,255,255,0.1)' }]}>
        <Text style={[v.label, { color: on ? t.acc : t.mute }]}>{label}</Text>
        <Text style={[v.chipValue, { color: '#e9ecef' }]} numberOfLines={1}>{value}</Text>
      </View>
    );
    const bar = [
      chip('WI-FI', (sum('wifi') + cap.seen).toLocaleString(), running.length > 0 || cap.wifi.running),
      chip('BT', (sum('ble') + cap.bleSeen).toLocaleString(), running.length > 0 || cap.ble.running),
      chip('SUB-GHZ', finds.toLocaleString(), scanning.length > 0 || cap.sdr.running),
      chip('LORA', loraOnAny ? String(loraN) : '—', loraOnAny),
      ...(scopes(live) || cellSt.unique ? [chip('CELLS', cellSt.unique.toLocaleString(), live.some((b) => isScopeBoard(b) ? b.run : isHvnt3rBoard(b)))] : []),
      chip('ADS-B', adsbOn ? String(ad.aircraft.length) : '—', adsbOn),
      chip('GPS', fix ? `${fix.from}${fixBoard?.gps ? ` · ${fixBoard.gps.sats} sats` : ''}` : search ? `searching · ${search.view} in view` : 'no fix', !!fix),
    ];
    return <LiveScreen bar={bar} startAll={startAll} stopAll={stopAll} canStart={(live.length > 0 || pcRadios || adsbReady) && !cap.busy} anyRun={anyRun} />;
  }

  return (
    <View style={{ gap: 16 }}>
      <Panel style={{ gap: 12 }}>
        <Heading>DRIVE</Heading>
        <View style={v.row}>
          <HudButton primary label="Start everything" trailing="▶" disabled={(!live.length && !pcRadios) || cap.busy} onPress={startAll} />
          <HudButton danger label="Stop everything" disabled={!anyRun} onPress={stopAll} />
          <Body mute small>{[pcRadios ? `this PC${lora.installed ? ' + LoRa' : ''}` : null, live.length ? `${live.length} board${live.length === 1 ? '' : 's'}${flippers.length ? ` (${flippers.length} Sub-GHz)` : ''}` : null].filter(Boolean).join(' · ') || 'Pair and connect boards on War Rig > Rune Link.'}</Body>
        </View>
        {cap.error || cap.wifi.error || cap.sdr.error ? <Body bad small>{cap.error || cap.wifi.error || cap.sdr.error}</Body> : null}
        <View style={v.tiles}>
          <Tile label="WI-FI" value={(sum('wifi') + cap.seen).toLocaleString()} sub={[cap.wifi.running ? `this PC: ${cap.seen.toLocaleString()} seen, ${cap.logged.toLocaleString()} logged` : pcRadios ? 'this PC: stopped' : null, radios.length ? `${rate('wifi').toLocaleString()}/min · ${running.length}/${live.length} boards` : null].filter(Boolean).join(' · ') || 'no board'} on={running.length > 0 || cap.wifi.running} />
          <Tile label="BLUETOOTH" value={(sum('ble') + cap.bleSeen).toLocaleString()} sub={[cap.ble.running ? `this PC: ${cap.bleSeen.toLocaleString()} seen, ${cap.bleLogged.toLocaleString()} logged` : cap.ble.off ? 'this PC: scanning off' : null, radios.length ? `${rate('ble').toLocaleString()}/min from boards` : null].filter(Boolean).join(' · ') || 'no board'} on={running.length > 0 || cap.ble.running} />
          <Tile label="SUB-GHZ" value={finds.toLocaleString()} sub={[cap.sdr.running ? `RTL-SDR: ${cap.sdr.finds} decodes` : null, flippers.length ? `${scanning.length}/${flippers.length} Flippers` : null, g.counts.tpms ? `${g.counts.tpms} TPMS` : null].filter(Boolean).join(' · ') || (pcRadios ? 'RTL-SDR: stopped' : 'no Flipper')} on={scanning.length > 0 || cap.sdr.running} />
          <Tile label="LORA" value={loraOnAny ? String(loraN) : '—'} sub={[loraBoards(bl).length ? `${loraBoards(bl).length} board${loraBoards(bl).length === 1 ? '' : 's'} · ${bl.recent.length} packets` : null, loraLive(lora) ? `this PC: ${lora.status!.profile?.label ?? ''}` : null].filter(Boolean).join(' · ') || (lora.installed ? 'stopped' : 'no LoRa board')} on={loraOnAny} />
          {scopes(live) || cellSt.unique ? <Tile label="CELLS" value={cellSt.unique.toLocaleString()} sub={`${cellSt.total.toLocaleString()} sightings${Object.keys(cellSt.operators).length ? ` · ${Object.keys(cellSt.operators).length} operators` : ''}`} on={live.some((b) => isScopeBoard(b) ? b.run : isHvnt3rBoard(b))} /> : null}
          <Tile label="GPS" value={fix ? coords(fix.lat, fix.lon) : search ? 'searching' : 'no fix'} sub={fix ? `from ${fix.from}${fixBoard?.gps ? ` · ${fixBoard.gps.sats} sats · ${speed(fixBoard.gps.spd)}` : (l.local && fix.from === LOCAL_GPS_NAME ? `${l.local.used != null ? ` · ${l.local.used} sats` : ''}${l.local.speed != null ? ` · ${speed(l.local.speed)}` : ''}` : '')}` : l.local?.status === 'ok' ? `searching${l.local.used != null ? ` · ${l.local.used}/${l.local.seen ?? 0} sats` : ''}` : search ? `${search.name} · ${search.view} satellites in view` : 'needs this computer\'s GPS or a board with GPS'} on={!!fix} />
        </View>
      </Panel>
      <LastRunCard />
      <Panel style={{ gap: 8 }}>
        <Heading>LIVE MAP</Heading>
        <LiveMap />
      </Panel>
      <DriveView />
    </View>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexGrow: 1, flexBasis: 160, borderWidth: 1, padding: 10, gap: 2 },
  label: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  value: { fontFamily: MONO_MED, fontSize: 24, fontVariant: ['tabular-nums'] },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chip: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, flexDirection: 'row', alignItems: 'baseline', gap: 6, maxWidth: 260, backgroundColor: 'rgba(10,10,13,0.94)' },
  chipValue: { fontFamily: MONO_MED, fontSize: 14, fontVariant: ['tabular-nums'], flexShrink: 1 },
  win: { borderWidth: 1, minWidth: 0, overflow: 'hidden' },
  winHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 4, gap: 6 },
  winTitle: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 0.8, flexShrink: 1 },
  winCount: { fontFamily: MONO_MED, fontSize: 12, fontVariant: ['tabular-nums'] },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 6 },
  card: { borderWidth: 1, padding: 6, gap: 1, width: 168, backgroundColor: 'rgba(0,0,0,0.35)' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardName: { fontFamily: MONO_MED, fontSize: 12, flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  jump: { position: 'absolute', right: 8, bottom: 6, paddingHorizontal: 8, paddingVertical: 2 },
  jumpText: { fontFamily: MONO_MED, fontSize: 11 },
});
