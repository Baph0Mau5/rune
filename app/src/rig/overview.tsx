// War Rig > Overview: one tile per War Rig page, each a few lines at a glance, all on one screen.
// The grid follows the window: 4 x 2 on landscape screens (uConsole 1024x576, Steam Deck 1280x800,
// desktop windows), 2 x 4 on tall or half-width windows and phones, 8 x 1 on very wide ones. Lines are
// short and each tile's lists are capped to what its height holds, so nothing scrolls. Each tile's
// button opens its page.
import { useCells } from '../cells/views';
import type { CellState } from '../cells/store';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Body, Heading, HudButton, Leader, Panel, SCREEN_MIN_WIDTH, useDense } from '../hudkit';
import { MONO, useTheme } from '../ui';
import { useLink } from '../boards/views';
import { searchingBoard } from '../boards/gpstext';
import { bestFix, connected } from '../boards/link';
import type { BoardLive, LinkState } from '../boards/types';
import { captureCards, useRadios } from '../radios/views';
import type { Radios } from '../radios/views';
import { useSubGhz } from '../subghz/views';
import type { SubGhzState } from '../subghz/store';
import { useAdsb } from '../adsb/views';
import type { AdsbState } from '../adsb/store';
import { loraSummary, useLora } from '../lora/views';
import type { LoraState } from '../lora/store';
import { getFleet, managerNodes, startFleet, subscribeFleet } from '../biscuit/fleet';
import type { FleetState } from '../biscuit/fleet';
import { goTo } from '../nav';

const n = (x: number) => x.toLocaleString();
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

function useTick(ms = 2000) {
  const [, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]);
}
function useFleetState(): FleetState {
  const [f, setF] = useState<FleetState>(getFleet());
  useEffect(() => { startFleet(); return subscribeFleet(setF); }, []);
  return f;
}

/** How the grid is laid out for this window, and how many list lines each tile has room for. */
type Fit = { cols: number; rows: number; fill: boolean; list: number; big: boolean };
const FitCtx = createContext<Fit>({ cols: 4, rows: 2, fill: true, list: 3, big: false });
function useFit(): Fit {
  const { width, height } = useWindowDimensions();
  const dense = useDense();
  // Below SCREEN_MIN_WIDTH (phones, narrow windows) the page scrolls as a whole: tiles take their own height.
  if (width < SCREEN_MIN_WIDTH) return { cols: 2, rows: 4, fill: false, list: 1, big: false };
  // The page area: the side menu takes ~240 px on wide windows, the bars ~110 (dense) to ~200 px of height.
  const w = width >= 1000 ? width - (dense ? 220 : 300) : width - 24;
  const h = height - (dense ? 110 : 200);
  const aspect = w / Math.max(1, h);
  const cols = aspect >= 3.2 ? 8 : aspect >= 1.15 ? 4 : 2;
  const rows = 8 / cols;
  const tileH = h / rows;
  // Header, three or four leader rows and the button take ~150 px (dense) / ~190 px; the rest is list lines.
  const lineH = dense ? 16 : 20;
  const list = Math.max(1, Math.min(6, Math.floor((tileH - (dense ? 150 : 190)) / lineH)));
  return { cols, rows, fill: true, list, big: !dense && tileH > 320 };
}

/** A tile: heading, a few lines, and a button to its page. */
function Tile({ title, page, label = 'Open', section = 'rig', children }: { title: string; page: string; label?: string; section?: string; children: React.ReactNode }) {
  const fit = useContext(FitCtx);
  return (
    <Panel style={fit.fill ? [st.tile, st.fill] : st.tile}>
      <Heading>{title}</Heading>
      <View style={[st.lines, fit.fill && st.fill]}>{children}</View>
      <HudButton label={label} trailing="→" onPress={() => goTo(section, page)} />
    </Panel>
  );
}
/** A short free line (a board, a note), cut to one line. */
function Line({ children, bad, mute }: { children: string; bad?: boolean; mute?: boolean }) {
  const t = useTheme();
  const { big } = useContext(FitCtx);
  return <Text style={[st.line, big && st.lineBig, { color: bad ? t.bad : mute ? t.mute : t.fg }]} numberOfLines={1}>{children}</Text>;
}
/** The first `cap` items, and a "+ N more" line when some are left out. */
function Capped<T>({ items, cap, render }: { items: T[]; cap: number; render: (x: T) => React.ReactNode }) {
  const shown = items.length > cap ? items.slice(0, Math.max(0, cap - 1)) : items;
  return <>{shown.map(render)}{items.length > shown.length ? <Line mute>{`+ ${items.length - shown.length} more`}</Line> : null}</>;
}

export function RigOverview() {
  const l = useLink();
  const rd = useRadios();
  const g = useSubGhz();
  const cells = useCells();
  const a = useAdsb();
  const lr = useLora();
  const f = useFleetState();
  useTick();
  const fit = useFit();
  const live = connected(l);
  const tiles = [
    <LinkTile key="link" l={l} live={live} />, <WifiTile key="wifi" live={live} rd={rd} />,
    <SubGhzTile key="subghz" g={g} live={live} />, <CellsTile key="cells" c={cells} live={live} />, <AdsbTile key="adsb" a={a} rd={rd} />,
    <BiscuitTile key="biscuit" l={l} f={f} />, <LoraTile key="lora" lr={lr} />,
    <ChannelsTile key="channels" live={live} />, <DriveTile key="drive" l={l} live={live} g={g} />,
  ];
  const rows: React.ReactNode[][] = [];
  for (let i = 0; i < tiles.length; i += fit.cols) rows.push(tiles.slice(i, i + fit.cols));
  const gap = useDense() ? 5 : 8;
  return (
    <FitCtx.Provider value={fit}>
      <View style={[{ gap }, fit.fill && st.fill]}>
        {rows.map((r, i) => (
          <View key={i} style={[st.row, { gap }, fit.fill && st.fill]}>
            {r.map((tile, j) => <View key={j} style={st.cell}>{tile}</View>)}
          </View>
        ))}
      </View>
    </FitCtx.Provider>
  );
}

function LinkTile({ l, live }: { l: LinkState; live: BoardLive[] }) {
  const { list } = useContext(FitCtx);
  const all = Object.values(l.boards);
  const rl = l.runeLink;
  const dongles = rl?.links ?? [];
  const held = dongles.reduce((s, d) => s + (d.boards?.length ?? 0), 0);
  const waiting = all.filter((b) => b.status !== 'connected' && b.status !== 'off');
  return (
    <Tile title="RUNE LINK" page="link">
      <Leader label="Boards" value={`${live.length}/${all.length} up`} />
      <Leader label="Dongles" value={dongles.length ? `${dongles.length} · ${held} held` : rl ? '1 ready' : 'none'} />
      <Leader label="Reconnecting" value={String(waiting.length)} />
      {l.passkeyFor ? <Line bad>Pairing code wanted</Line> : null}
      <Capped items={live} cap={list} render={(b) => <Line key={b.address} mute>{`● ${b.name}`}</Line>} />
    </Tile>
  );
}

function WifiTile({ live, rd }: { live: BoardLive[]; rd: Radios | null }) {
  const sum = (k: 'wifi' | 'ble') => live.reduce((s, b) => s + (b.stat?.[k] ?? 0), 0);
  const rows = live.reduce((s, b) => s + (b.sd?.rows ?? 0), 0);
  const running = live.filter((b) => b.run).length;
  const cards = captureCards(rd);
  return (
    <Tile title="WI-FI / BLUETOOTH" page="wifi">
      <Leader label="Wi-Fi" value={live.length ? n(sum('wifi')) : '—'} />
      <Leader label="Bluetooth" value={live.length ? n(sum('ble')) : '—'} />
      <Leader label="Rows" value={live.length ? n(rows) : '—'} />
      <Leader label="Scanning" value={live.length ? `${running}/${live.length}` : '—'} />
      <Leader label="This PC" value={rd ? (cards.length ? plural(cards.length, 'adapter') : 'none') : '—'} />
      {rd?.kismet?.installed ? <Leader label="Kismet" value={rd.kismet.running ? `${n(rd.kismet.devices ?? 0)} dev` : 'off'} /> : null}
    </Tile>
  );
}

// LTE cells from sigil-scope boards (cells/store.ts): opens the Map tab, where they are drawn.
function CellsTile({ c, live }: { c: CellState; live: BoardLive[] }) {
  const { list } = useContext(FitCtx);
  const scopes = live.filter((b) => String(b.info?.fw ?? '').startsWith('sigil-scope/'));
  const ops = Object.entries(c.operators).sort((a, b) => b[1] - a[1]);
  const last = c.recent[0];
  return (
    <Tile title="CELLS" section="map" page="overview" label="Map">
      <Leader label="Cells" value={n(c.unique)} />
      <Leader label="Sightings" value={n(c.total)} />
      <Leader label="Scanners" value={scopes.length ? `${scopes.filter((b) => b.run).length}/${scopes.length} running` : 'none'} />
      <Capped items={ops} cap={Math.max(1, list - 1)} render={([op, k]) => <Line key={op} mute>{`● ${op}  ${n(k)}`}</Line>} />
      {last ? <Line mute>{`last: ${last.mhz.toFixed(1)} MHz b${last.band} PCI ${last.pci}${last.lat == null ? ' (no position)' : ''}`}</Line> : null}
      {c.writeError ? <Line bad>Log write failed</Line> : null}
    </Tile>
  );
}

function SubGhzTile({ g, live }: { g: SubGhzState; live: BoardLive[] }) {
  const { list } = useContext(FitCtx);
  const src = Object.values(g.sources);
  const on = src.filter((s) => s.run);
  const finds = g.total - (g.counts.activity ?? 0);
  const last = g.recent[0];
  const flippers = live.filter((b) => b.kind === 'flipper').length;
  return (
    <Tile title="SUB-GHZ" page="subghz">
      <Leader label="Finds" value={n(finds)} />
      <Leader label="Listening" value={src.length ? `${on.length}/${src.length}` : 'none'} />
      <Leader label="Flippers" value={String(flippers)} />
      <Capped items={on} cap={Math.max(1, list - 1)} render={(s) => <Line key={s.address} mute>{`● ${s.name} ${s.mhz ? `${s.mhz} MHz` : ''}`}</Line>} />
      {last ? <Line mute>{`last: ${last.proto || last.kind} ${last.mhz ? `${last.mhz} MHz` : ''}`}</Line> : null}
      {g.writeError ? <Line bad>Log write failed</Line> : null}
    </Tile>
  );
}

function AdsbTile({ a, rd }: { a: AdsbState; rd: Radios | null }) {
  const { list } = useContext(FitCtx);
  const s = a.status;
  const pos = a.aircraft.filter((x) => x.lat != null).length;
  return (
    <Tile title="ADS-B" page="adsb">
      <Leader label="Decoding" value={s ? (s.running ? 'on' : s.installed ? 'off' : 'not installed') : '—'} />
      <Leader label="Aircraft" value={s?.running ? `${a.aircraft.length} · ${pos} pos` : '—'} />
      <Leader label="Logged" value={s ? n(s.logged) : '—'} />
      <Leader label="SDRs" value={rd ? String(rd.sdr.length) : '—'} />
      {a.aircraft.slice(0, list).map((x) => <Line key={x.hex} mute>{`✈ ${(x.flight || x.reg || x.hex).trim()}${typeof x.alt === 'number' ? ` ${n(x.alt)} ft` : ''}`}</Line>)}
      {a.error ? <Line bad>{a.error}</Line> : null}
    </Tile>
  );
}

function BiscuitTile({ l, f }: { l: LinkState; f: FleetState }) {
  const biscuits = Object.values(l.boards).filter((b) => b.kind === 'biscuit');
  const m = f.manager ? l.boards[f.manager] : undefined;
  const nodes = managerNodes(l);
  const saved = nodes.filter((x) => !x.pending);
  const online = saved.filter((x) => x.online).length;
  const found = nodes.filter((x) => x.pending).length;
  const cfg = m?.bnodes;
  return (
    <Tile title="BISCUIT" page="biscuit">
      <Leader label="Biscuits" value={String(biscuits.length)} />
      <Leader label="Manager" value={f.manager ? (m?.status === 'connected' ? (f.managerName ?? m.name) : 'not connected') : 'none'} />
      <Leader label="Nodes" value={f.manager ? `${online}/${saved.length} online` : '—'} />
      {cfg ? <Leader label="Fleet" value={`${cfg.encrypt ? 'Secure' : 'Extended'} ${cfg.known}/${cfg.capacity}`} /> : null}
      {found ? <Line>{`${found} found, not added`}</Line> : null}
      {f.discoverUntil > Date.now() ? <Line>Discovery open</Line> : null}
    </Tile>
  );
}

function LoraTile({ lr }: { lr: LoraState }) {
  const s = loraSummary(lr);
  const st = lr.status;
  return (
    <Tile title="LORA" page="lora">
      <Leader label="Nodes heard" value={s.value} />
      <Line mute>{s.state}</Line>
      {st?.region ? <Leader label="Region" value={st.region} /> : null}
      {st?.profile?.frequency_hz ? <Leader label="Freq" value={`${(st.profile.frequency_hz / 1e6).toFixed(3)} MHz`} /> : null}
      {st ? <Leader label="Transmit" value={st.transmit ? 'on' : 'off'} /> : null}
      {lr.error ? <Line bad>{lr.error}</Line> : null}
    </Tile>
  );
}

function ChannelsTile({ live }: { live: BoardLive[] }) {
  const { list } = useContext(FitCtx);
  const withChans = live.filter((b) => b.chans);
  const manual = withChans.filter((b) => b.chans!.mode === 'manual').length;
  return (
    <Tile title="CHANNELS" page="channels">
      <Leader label="Boards" value={withChans.length ? `${withChans.length} · ${manual} manual` : 'none'} />
      <Capped items={withChans} cap={list + 2} render={(b) => <Line key={b.address} mute>{`${b.name}: ${b.chans!.mode === 'auto' ? 'auto' : b.chans!.chans.join(',')}`}</Line>} />
      {!withChans.length ? <Body mute small>No connected board reports its channels.</Body> : null}
    </Tile>
  );
}

function DriveTile({ l, live, g }: { l: LinkState; live: BoardLive[]; g: SubGhzState }) {
  const fix = bestFix();
  const search = fix ? null : searchingBoard(live, Date.now());
  const running = live.some((b) => b.run) || Object.values(g.sources).some((s) => s.run);
  const low = live.filter((b) => b.batt?.present && (b.batt.pct ?? 100) < 20);
  return (
    <Tile title="GPS & DRIVE" section="drive" page="live" label="Drive">
      <Leader label="Drive" value={running ? 'running' : 'stopped'} />
      <Leader label="GPS" value={fix ? `fix · ${fix.from}` : search ? `searching · ${search.view} in view` : 'no fix'} />
      <Leader label="Low battery" value={low.length ? low.map((b) => b.name).join(', ') : 'none'} />
      {l.error ? <Line bad>{l.error}</Line> : null}
    </Tile>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  row: { flexDirection: 'row' },
  cell: { flex: 1, minWidth: 0 },
  tile: { gap: 4, overflow: 'hidden' },
  lines: { gap: 1 },
  line: { fontFamily: MONO, fontSize: 12, lineHeight: 16 },
  lineBig: { fontSize: 14, lineHeight: 20 },
});
