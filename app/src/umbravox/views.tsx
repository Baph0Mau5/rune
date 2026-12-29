// War Rig > Umbravox: every Umbravox core Rune sees, in any of its bridge modes.
// Rune mode: it advertises as UMBRAVOX-XXXX with the Sigil service and speaks the Sigil protocol (info has
// fw "umbravox/…"), so it is a plain Sigil board that is listed here, with its nodes (cluster) and
// "Let nodes join" (cluster accept). Over USB it answers Sigil commands on its serial port.
// Biscuit mode: it advertises as "Biscuit" and says "Umbravox" in Device Information; it takes only the
// wardrive commands (no node management). WarDriveGo mode: it advertises as Umbravox-XXXXXX and speaks
// GhostLink (desktop/ghostlink.js turns that into Biscuit lines). Either way it exports the Wi-Fi access
// points it and its nodes saw in the last 60 s, and Rune positions them with its own GPS fix.
// Protocol notes: docs/protocols/mochinet-and-umbravox.md.
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Cell, Heading, HudButton, Leader, Panel, Rule, Screen, Tag, useDense } from '../hudkit';
import { MONO_MED, SANS_BOLD, useTheme } from '../ui';
import { BoardLive, LinkState, bestFix, connectBoard, disconnectBoard, getLink, sendTo, startDrive, startLink, stopDrive, subscribeLink } from '../boards/link';
import { gpsText } from '../boards/views';
import { mac } from '../privacy';
import { rgba } from '../theme/palette';
import { getFeed, subscribeFeed, FeedAp } from '../drive/feed';
import { activityOf, bandOf, bssidAngle, rssiRadius, spectrum } from '../rites/geometry';
import { Candle, RuneText } from '../rites/kit';
import { Seal } from '../rites/seal';
import { heatTick } from '../rites/heat';
import { coreNodes } from '../rites/power';
import { DEV_TAB, devBoard, startDevFeed } from '../rites/devdata';
import { CoreFiles, cancelCorePull, getCoreFiles, listCoreFiles, subscribeCoreFiles } from './pull';

function useLinkState(): LinkState {
  const [s, setS] = useState<LinkState>(getLink());
  useEffect(() => { startLink(); return subscribeLink(setS); }, []);
  return s;
}

const STATUS_TEXT: Record<string, string> = {
  off: 'not connected', connecting: 'connecting…', pairing: 'pairing…', connected: 'connected', lost: 'link lost', reconnecting: 'reconnecting…', waiting: 'not in range', error: 'error',
};
const n0 = (v?: number) => (v == null ? '—' : Math.round(v).toLocaleString());
export const isUmbravox = (b: { bmfr?: string; maker?: string; name?: string }) => b.bmfr === 'Umbravox' || b.maker === 'Umbravox' || /^Umbravox/i.test(b.name ?? '');

// An UMBRAVOX on the Sigil protocol: its info says so. Not connected yet, a scan result named UMBRAVOX-XXXX
// is one (case-sensitive on purpose: the older WarDriveGo mode is "Umbravox-XXXXXX" and takes the GhostLink path).
// Until its first info line arrives (connecting, pairing, or info never comes) the card is known by the name the scan gave it.
export const isSigilUmbravox = (b: BoardLive) => b.kind !== 'biscuit' && (String(b.info?.fw ?? '').startsWith('umbravox/') || /^UMBRAVOX-/.test(b.name));
const ago = (sec: number) => (sec < 60 ? `${sec}s ago` : sec < 3600 ? `${Math.floor(sec / 60)}m ago` : `${Math.floor(sec / 3600)}h ago`);

type Row = { address: string; name: string; mode: string; status: string; board?: BoardLive };
function umbravoxes(s: LinkState): Row[] {
  const boards = Object.values(s.boards);
  const rows: Row[] = boards.filter((b) => (b.kind === 'biscuit' && isUmbravox(b)) || isSigilUmbravox(b))
    .map((b) => ({ address: b.address, name: b.name, mode: b.kind === 'biscuit' ? (b.blink === 'ghostlink' ? 'WarDriveGo bridge' : 'Biscuit bridge') : 'Rune link', status: b.status, board: b }));
  // A scan result is listed only while Rune has no card for that address, and not when a card (say its USB one)
  // already carries the same ID: UMBRAVOX-XXXX is the board's ID XXXX.
  const known = new Set(boards.map((b) => (b.info?.id ? `UMBRAVOX-${String(b.info.id).toUpperCase()}` : '')));
  for (const f of s.found) if (f.kind === 'sigil' && f.name.startsWith('UMBRAVOX-') && !s.boards[f.address] && !known.has(f.name.toUpperCase())) rows.push({ address: f.address, name: f.name, mode: 'Rune link', status: f.connected ? 'connected' : 'off' });
  for (const f of s.found) if (f.flavor === 'ghostlink' && f.maker === 'Umbravox' && !s.boards[f.address]) rows.push({ address: f.address, name: f.name, mode: 'WarDriveGo bridge', status: f.connected ? 'connected' : 'off' });
  return rows.sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected') || a.name.localeCompare(b.name));
}

export function UmbravoxView() {
  const s0 = useLinkState();
  const [, tick] = useState(0);
  useEffect(() => { if (!DEV_TAB) return; startDevFeed(); const i = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(i); }, []);
  const s = DEV_TAB ? { ...s0, supported: true, boards: { ...s0.boards, 'dev:umbravox': devBoard() } } : s0; // dev: ?rites=tab
  const rows = umbravoxes(s);
  const [pick, setPick] = useState<string | null>(null);
  const sel = rows.find((r) => r.address === pick) ?? rows.find((r) => r.status === 'connected') ?? rows[0];
  return (
    <Screen>
      <Cell flex={1}><UmbravoxList s={s} rows={rows} sel={sel?.address} onPick={setPick} /></Cell>
      <Cell flex={1.3}><CorePanel row={sel} /></Cell>
    </Screen>
  );
}

// ---------- every Umbravox ----------

function UmbravoxList({ s, rows, sel, onPick }: { s: LinkState; rows: Row[]; sel?: string; onPick: (a: string) => void }) {
  const t = useTheme();
  if (!s.supported) return <Panel><Heading>UMBRAVOX</Heading><Body>Bluetooth works in the Linux desktop app for now.</Body></Panel>;
  return (
    <Panel style={{ gap: 10 }}>
      <Heading>{`UMBRAVOX (${rows.length})`}</Heading>
      <Body mute small>Every Umbravox core Rune keeps or a scan found. Turn BRIDGE on in the header and pick RUNE under ATTUNE &gt; BRIDGE, or plug a screenless core into USB, then connect it here or on War Rig &gt; Rune Link.</Body>
      {rows.length === 0 ? <Body mute>No Umbravox yet. In Rune mode it advertises as UMBRAVOX-XXXX. In Biscuit mode it shows up on Rune Link as a Biscuit: connect it there and it moves to this tab.</Body> : null}
      {rows.map((r) => {
        const up = r.status === 'connected';
        const on = r.address === sel;
        return (
          <View key={r.address} style={[st.card, { borderColor: on ? rgba(t.violet, 0.5) : t.line2, backgroundColor: on ? t.tones.violet.body : t.glass }]}>
            {on ? <Candle /> : null}
            <View style={st.head}>
              <Text style={[st.title, { color: t.fg }]}>{r.name}</Text>
              {r.board?.run ? <Tag kind="violet">● WARDRIVING</Tag> : null}
              <Tag kind={up ? 'lime' : 'plain'}>{(STATUS_TEXT[r.status] ?? r.status).toUpperCase()}</Tag>
            </View>
            <Body mute small>{[r.mode, r.board?.bfw ? `firmware ${r.board.bfw}` : null, mac(r.address)].filter(Boolean).join(' · ')}</Body>
            {r.board?.error ? <Body bad small>{r.board.error}</Body> : null}
            <View style={st.row}>
              {!on ? <HudButton label="Show" onPress={() => onPick(r.address)} /> : null}
              {!r.board || (!up && r.status === 'off') ? <HudButton label="Connect" primary onPress={() => connectBoard(r.address)} /> : null}
              {r.board && r.status !== 'off' ? <HudButton label="Disconnect" danger onPress={() => disconnectBoard(r.address)} /> : null}
            </View>
          </View>
        );
      })}
      <Rule />
      <Body mute small>In Biscuit and WarDriveGo mode Umbravox has no remote node commands, so its fleet is set up on the board. In Rune mode it lists its nodes and Let nodes join opens enrollment. Rune receives the Wi-Fi access points the core and its nodes saw in the last 60 seconds, and logs them with the GPS fix of this computer or a connected board.</Body>
    </Panel>
  );
}

// ---------- the selected core ----------

function CorePanel({ row }: { row?: Row }) {
  const t = useTheme();
  const b = row?.board;
  if (!row || !b) {
    return (
      <Panel style={{ gap: 10 }}>
        <Heading>CORE</Heading>
        <Body mute>{row ? 'Connect this Umbravox to start a wardrive from Rune.' : 'Connect an Umbravox to see it here.'}</Body>
        <View style={{ alignItems: 'center', paddingVertical: 8, gap: 6 }}>
          <Seal size={240} seeking />
          <Text style={[st.label, { color: t.mute }]}>NO CORE ATTUNED</Text>
        </View>
      </Panel>
    );
  }
  const up = b.status === 'connected';
  if (isSigilUmbravox(b)) return <SigilCore b={b} />;
  const ghost = b.blink === 'ghostlink';
  const fix = bestFix();
  const caps = b.ghost?.caps;
  const up5 = !caps || /5g/.test(caps.bands ?? '');
  return (
    <Panel style={{ gap: 10 }}>
      <Heading>{`CORE · ${b.name.toUpperCase()}`}</Heading>
      <CoreRite b={b} />
      <Leader label="Logged by Rune" value={n0(b.logged)} />
      <View style={st.row}>
        {b.run
          ? <HudButton label="Stop wardrive" danger disabled={!up} onPress={() => stopDrive(b.address)} />
          : <>
              <HudButton label="Wardrive" primary disabled={!up} onPress={() => startDrive(b.address)} />
              <HudButton label="2.4 GHz only" disabled={!up} onPress={() => startDrive(b.address, 'CMD:wardrive:')} />
              {up5 ? <HudButton label="5 GHz only" disabled={!up} onPress={() => startDrive(b.address, 'CMD:wardrive5g:')} /> : null}
            </>}
      </View>
      {!fix ? <Body bad small>No GPS fix: rows arrive but are not logged until this computer or a connected board has a fix.</Body> : null}
      <Rule />
      <Leader label="Bridge" value={ghost ? 'WarDriveGo (GhostLink)' : 'Biscuit'} />
      <Leader label="Position from" value={fix ? fix.from : 'no fix yet'} />
      {caps?.chip ? <Leader label="Chip" value={caps.chip} /> : null}
      {caps?.bands ? <Leader label="Bands" value={caps.bands.replace(/,/g, ' + ')} /> : null}
      {b.ghost?.plan ? <Leader label="Channel plan" value={b.ghost.plan} /> : null}
      {b.ghost?.status ? <Leader label="Status" value={b.ghost.status} /> : null}
      {b.ghost?.health ? <Leader label="Health" value={b.ghost.health} /> : null}
      {b.resumes ? <Leader label="Restarted after reconnects" value={String(b.resumes)} /> : null}
      <Rule />
      <Text style={[st.label, { color: t.mute }]}>LOG</Text>
      {(b.log ?? []).slice(-8).map((l, i) => <Text key={i} style={[st.log, { color: t.mute }]} numberOfLines={1}>{l}</Text>)}
      {!(b.log ?? []).length ? <Body mute small>Nothing yet.</Body> : null}
    </Panel>
  );
}

// An UMBRAVOX on the Sigil protocol: counts from its stat lines, start and stop as for any Sigil board.
function useCoreFiles(address: string): CoreFiles | undefined {
  const [s, setS] = useState(getCoreFiles()[address]);
  useEffect(() => subscribeCoreFiles((all) => setS(all[address])), [address]);
  return s;
}

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1048576).toFixed(1)} MB`);

// "nofix/WD-0012.csv" -> " · 5 placed · 2 unplaced" once Rune has tried to put its scans on a track.
function placedNote(name: string, placed?: Record<string, { placed: number; unplaced: number }>) {
  const m = /^nofix\/WD-(.+)\.csv$/.exec(name);
  const c = m && placed ? placed[m[1]] : undefined;
  return c ? ` · ${c.placed} placed · ${c.unplaced} unplaced` : '';
}

// The handheld's logs (SD card) pulled over Bluetooth into Documents/Rune/umbravox/<id>/; sessions then go to Uploads.
function CoreFilesPanel({ b, up }: { b: BoardLive; up: boolean }) {
  const t = useTheme();
  const f = useCoreFiles(b.address);
  const id = String(b.info?.id ?? b.name.replace(/^UMBRAVOX-/, ''));
  const busy = !!(f?.listing || f?.job);
  const left = (f?.queue.length ?? 0) + (f?.job ? 1 : 0);
  const fresh = (f?.files ?? []).filter((x) => x.pulled == null || x.pulled < x.size).length;
  return (
    <View style={{ gap: 6 }}>
      <Text style={[st.label, { color: t.mute }]}>{`FILES${f?.files.length ? ` (${f.files.length})` : ''}`}</Text>
      {f?.unsupported ? <Body mute small>This firmware cannot send its logs yet. Update UMBRAVOX, or copy them off the SD card.</Body> : (
        <View style={st.row}>
          <HudButton label={busy ? 'Importing…' : 'Import new logs'} primary disabled={!up || busy} onPress={() => listCoreFiles(b.address, id, true)} />
          <HudButton label="List" disabled={!up || busy} onPress={() => listCoreFiles(b.address, id)} />
          {f?.job ? <HudButton label="Stop" danger onPress={() => cancelCorePull(b.address)} /> : null}
        </View>
      )}
      {f?.job ? <Leader label={f.job.name.replace(/^[a-z]+\//, '')} value={`${kb(f.job.got)} of ${kb(f.job.size)}${left > 1 ? ` · ${left - 1} more after` : ''}`} /> : null}
      {f && !f.job && f.listedAt ? <Body mute small>{`${f.saved ? `${f.saved} imported this time. ` : ''}${fresh ? `${fresh} new or grown on the card.` : 'Everything on the card is in Rune.'}`}</Body> : null}
      {(f?.files ?? []).slice(0, 8).map((x) => (
        <Leader key={x.name} label={x.name.replace(/^[a-z]+\//, '')} value={`${kb(x.size)} · ${x.pulled == null ? 'not imported' : x.pulled < x.size ? 'grown since import' : 'imported'}${placedNote(x.name, f?.placed)}`} />
      ))}
      {f?.error ? <Body bad small>{f.error}</Body> : null}
      {f?.lastSaved ? <Body mute small>{`Saved in ${f.lastSaved.replace(/\/[^/]+\/[^/]+$/, '')}. Session logs show on SIGINT > Uploads.`}</Body> : null}
    </View>
  );
}

function SigilCore({ b }: { b: BoardLive }) {
  const t = useTheme();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const up = b.status === 'connected';
  const fix = bestFix();
  const nodes = Object.values(b.cnodes ?? {}).sort((x, y) => y.lastAt - x.lastAt);
  const core = b.cluster?.role === 'core';
  const coords = Object.values(b.ccoords ?? {}).sort((x, y) => x.id.localeCompare(y.id));
  const direct = nodes.filter((x) => !x.via);
  // A node whose coordinator is not in the list (it fell out of the line, or went quiet first).
  const orphans = nodes.filter((x) => x.via && !b.ccoords?.[x.via]);
  return (
    <Panel style={{ gap: 10 }}>
      <Heading>{`CORE · ${b.name.toUpperCase()}`}</Heading>
      <CoreRite b={b} />
      <View style={st.row}>
        {b.run ? <HudButton label="Stop" danger disabled={!up} onPress={() => stopDrive(b.address)} /> : <HudButton label="Drive" primary disabled={!up} onPress={() => startDrive(b.address)} />}
        <HudButton label="Let nodes join" disabled={!up || !core} onPress={() => sendTo(b.address, 'cluster accept')} />
      </View>
      {!core && up ? <Body mute small>This core is not set to lead a cluster, so there is no node enrollment to open.</Body> : null}
      {!fix ? <Body bad small>No GPS fix: rows arrive but are not logged until this computer or a connected board has a fix.</Body> : null}
      <Rule />
      <Leader label="Link" value={b.address.startsWith('usb:') ? 'USB' : 'Rune link (Bluetooth)'} />
      <Leader label="Firmware" value={String(b.info?.fw ?? '—')} />
      {b.info?.board ? <Leader label="Board" value={String(b.info.board)} /> : null}
      <Leader label="Screen / SD" value={`${b.info?.screen ? 'screen' : 'no screen'} · ${b.info?.sd ? 'SD' : 'no SD'}`} />
      <Leader label="GPS" value={gpsText(b)} />
      <Leader label="Position from" value={fix ? fix.from : 'no fix yet'} />
      <Rule />
      <Text style={[st.label, { color: t.mute }]}>{`NODES (${nodes.length})`}</Text>
      {nodes.length === 0 && !coords.length ? <Body mute small>{core ? 'No nodes linked yet. Press Let nodes join, then power a node.' : 'No nodes.'}</Body> : null}
      {direct.map((x) => (
        <Leader key={x.id} label={`UMBRAVOX-${x.id}`} value={`${n0(x.rx)} records · heard ${ago(Math.max(0, Math.round((now - x.lastAt) / 1000)))}`} />
      ))}
      {coords.map((c) => (
        <View key={c.id} style={{ gap: 4 }}>
          <Leader label={`COORDINATOR ${c.id}`} value={`${c.nodes} node${c.nodes === 1 ? '' : 's'} · ${n0(c.rx)} records · heard ${ago(Math.max(0, Math.round((now - c.lastAt) / 1000)))}`} />
          {nodes.filter((x) => x.via === c.id).map((x) => (
            <Leader key={x.id} label={`   └ UMBRAVOX-${x.id}`} value={`${n0(x.rx)} records · heard ${ago(Math.max(0, Math.round((now - x.lastAt) / 1000)))}`} />
          ))}
        </View>
      ))}
      {orphans.map((x) => (
        <Leader key={x.id} label={`UMBRAVOX-${x.id} (via ${x.via})`} value={`${n0(x.rx)} records · heard ${ago(Math.max(0, Math.round((now - x.lastAt) / 1000)))}`} />
      ))}
      <Rule />
      <CoreFilesPanel b={b} up={up} />
      <Rule />
      <Text style={[st.label, { color: t.mute }]}>LOG</Text>
      {(b.log ?? []).slice(-8).map((l, i) => <Text key={i} style={[st.log, { color: t.mute }]} numberOfLines={1}>{l}</Text>)}
      {!(b.log ?? []).length ? <Body mute small>Nothing yet.</Body> : null}
    </Panel>
  );
}

// ---------- the core's circle (UMBRAVOX's scan screen, redone for Rune) ----------

// Where an access point sits on the circle is a hash of its BSSID, keyed once per app start (the device keys
// it per boot): stable for a whole drive, and not a bearing.
const SEED = Math.floor(Math.random() * 2 ** 31);
const WINDOW_MS = 60_000;

function useFeedAps(): FeedAp[] {
  const [f, setF] = useState(getFeed());
  useEffect(() => subscribeFeed(setF), []);
  return f.aps;
}

/** Tiles, the circle (this core's and its nodes' access points from the last 60 s) and the channels seen. */
function CoreRite({ b }: { b: BoardLive }) {
  const t = useTheme();
  const dense = useDense();
  const aps = useFeedAps();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const [w, setW] = useState(0);
  // The feed keeps the last board to hear each access point; a core's nodes reach Rune through it, so this is the
  // core and its nodes. Matched by name, as the feed records it.
  const mine = aps.filter((a) => a.from === b.name && now - a.last < WINDOW_MS);
  const five = mine.filter((a) => bandOf(a.ch) === '5').length;
  const contacts = mine.map((a) => ({ key: a.bssid, a: bssidAngle(a.bssid, SEED), r: rssiRadius(a.rssi, 1), color: bandOf(a.ch) === '5' ? t.acc : t.violet2, age: (now - a.last) / 1000 }));
  // Node sigils in a stable order (by id), so a node keeps its slot; live means heard within 75 s.
  const cn = coreNodes(b.cnodes, now, b.ccoords);
  // Heat from each node's report count: the more it reports, the hotter its sigil (full at 20 reports a minute).
  const heat = useRef({ heats: {} as Record<string, number>, marks: {} as Record<string, number>, at: Date.now() });
  const tNow = Date.now();
  const h = heatTick(heat.current.heats, heat.current.marks, cn.map((n) => ({ key: n.key, count: n.rx })), tNow - heat.current.at, 20);
  if (h.advanced) heat.current = { heats: h.heats, marks: h.marks, at: tNow };
  const nodes = cn.map((n) => ({ key: n.key, live: n.live, flareAt: n.flareAt, heat: h.heats[n.key] }));
  const tileW = dense ? 116 : 148;
  const size = Math.round(Math.max(160, Math.min(dense ? 260 : 380, w - tileW - 14)) * 0.92);
  return (
    <View style={{ gap: 8 }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <View style={{ width: tileW, gap: 6 }}>
          <Tile label="WI-FI" value={n0(b.stat?.wifi ?? b.bcount?.wifi)} stripe={t.violet2} />
          <Tile label="5 GHZ SEEN" value={n0(five)} stripe={t.acc} />
          <Tile label="BLE" value={n0(b.stat?.ble ?? b.bcount?.ble)} stripe={t.alert} />
          <Tile label="PER MIN" value={n0(b.rate?.wifi)} stripe={t.line2} />
        </View>
        {w ? <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
          <Seal core={b.cluster?.role === 'core'} size={size} activity={activityOf(b.rate?.wifi ?? 0)} seeking={!b.run} contacts={contacts} nodes={nodes} />
          <Text style={[st.label, { color: t.mute }]}>{`${mine.length} HEARD · LAST 60 S · ANGLE IS NOT A BEARING`}</Text>
        </View> : null}
      </View>
      <Spectrum aps={mine} />
    </View>
  );
}

function Tile({ label, value, stripe }: { label: string; value: string; stripe: string }) {
  const t = useTheme();
  const dense = useDense();
  return (
    <View style={[st.tile, { borderColor: t.line2, borderLeftColor: stripe, backgroundColor: t.glass }]}>
      <Text style={[st.label, { color: t.mute }]}>{label}</Text>
      <RuneText text={value} style={[st.big, dense && { fontSize: 16 }, { color: t.fg }]} runeColor={stripe} />
    </View>
  );
}

/** Access points per channel, from the same 60 s: 2.4 GHz 1-13, a gap, the 5 GHz channels seen. */
function Spectrum({ aps }: { aps: FeedAp[] }) {
  const t = useTheme();
  const sp = spectrum(aps);
  const max = Math.max(1, ...sp.g24, ...sp.g5.map((x) => x.n));
  const bar = (n: number, color: string, key: string) => (
    <View key={key} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }}>
      <View style={{ height: `${Math.round((n / max) * 100)}%`, minHeight: n ? 2 : 1, backgroundColor: n ? color : t.line }} />
    </View>
  );
  return (
    <View style={{ gap: 4 }}>
      <View style={{ height: 40, flexDirection: 'row', gap: 3, alignItems: 'flex-end' }}>
        {sp.g24.map((n, i) => bar(n, t.violet2, `a${i}`))}
        <View style={{ width: 10 }} />
        {sp.g5.length ? sp.g5.map((x) => bar(x.n, t.acc, `b${x.ch}`)) : bar(0, t.acc, 'none')}
      </View>
      <Text style={[st.label, { color: t.mute }]}>{`CHANNELS SEEN · LAST 60 S · 2.4 GHZ 1-13${sp.g5.length ? ` · 5 GHZ ${sp.g5.map((x) => x.ch).join(' ')}` : ''}`}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  card: { borderWidth: 1, padding: 10, gap: 6, position: 'relative' },
  tile: { borderWidth: 1, borderLeftWidth: 3, paddingHorizontal: 10, paddingVertical: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { fontFamily: SANS_BOLD, fontSize: 16 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  stat: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6, minWidth: 90 },
  label: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2 },
  big: { fontFamily: SANS_BOLD, fontSize: 20 },
  log: { fontFamily: MONO_MED, fontSize: 11 },
});
