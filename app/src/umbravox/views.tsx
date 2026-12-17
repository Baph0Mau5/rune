// War Rig > Umbravox: every Umbravox core Rune sees, in any of its bridge modes.
// Rune mode: it advertises as UMBRAVOX-XXXX with the Sigil service and speaks the Sigil protocol (info has
// fw "umbravox/…"), so it is a plain Sigil board that is listed here, with its nodes (cluster) and
// "Let nodes join" (cluster accept). Over USB it answers Sigil commands on its serial port.
// Biscuit mode: it advertises as "Biscuit" and says "Umbravox" in Device Information; it takes only the
// wardrive commands (no node management). WarDriveGo mode: it advertises as Umbravox-XXXXXX and speaks
// GhostLink (desktop/ghostlink.js turns that into Biscuit lines). Either way it exports the Wi-Fi access
// points it and its nodes saw in the last 60 s, and Rune positions them with its own GPS fix.
// Protocol notes: docs/protocols/mochinet-and-umbravox.md.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Cell, Heading, HudButton, Leader, Panel, Rule, Screen, Tag } from '../hudkit';
import { MONO_MED, SANS_BOLD, useTheme } from '../ui';
import { BoardLive, LinkState, bestFix, connectBoard, disconnectBoard, getLink, sendTo, startDrive, startLink, stopDrive, subscribeLink } from '../boards/link';
import { mac } from '../privacy';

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
  const s = useLinkState();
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
          <View key={r.address} style={[st.card, { borderColor: on ? '#5A3E85' : t.line2, backgroundColor: on ? 'rgba(18,13,25,0.9)' : 'rgba(17,17,21,0.9)' }]}>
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
      <Body mute small>In Biscuit and WarDriveGo mode Umbravox has no remote node commands, so its fleet is set up on the board. In Rune mode it lists its nodes and Let nodes join opens enrollment. Rune receives the Wi-Fi access points the core and its nodes saw in the last 60 seconds, and logs them with this computer's GPS fix.</Body>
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
      <View style={st.row}>
        <View style={[st.stat, { borderColor: t.line2 }]}><Text style={[st.label, { color: t.mute }]}>WI-FI</Text><Text style={[st.big, { color: t.fg }]}>{n0(b.bcount?.wifi)}</Text></View>
        <View style={[st.stat, { borderColor: t.line2 }]}><Text style={[st.label, { color: t.mute }]}>LOGGED</Text><Text style={[st.big, { color: t.fg }]}>{n0(b.logged)}</Text></View>
        <View style={[st.stat, { borderColor: t.line2 }]}><Text style={[st.label, { color: t.mute }]}>PER MIN</Text><Text style={[st.big, { color: t.fg }]}>{n0(b.rate?.wifi)}</Text></View>
      </View>
      <View style={st.row}>
        {b.run
          ? <HudButton label="Stop wardrive" danger disabled={!up} onPress={() => stopDrive(b.address)} />
          : <>
              <HudButton label="Wardrive" primary disabled={!up} onPress={() => startDrive(b.address)} />
              <HudButton label="2.4 GHz only" disabled={!up} onPress={() => startDrive(b.address, 'CMD:wardrive:')} />
              {up5 ? <HudButton label="5 GHz only" disabled={!up} onPress={() => startDrive(b.address, 'CMD:wardrive5g:')} /> : null}
            </>}
      </View>
      {!fix ? <Body bad small>No GPS fix: rows arrive but are not logged until this computer or a Sigil board has a fix.</Body> : null}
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
function SigilCore({ b }: { b: BoardLive }) {
  const t = useTheme();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const up = b.status === 'connected';
  const fix = bestFix();
  const nodes = Object.values(b.cnodes ?? {}).sort((x, y) => y.lastAt - x.lastAt);
  const core = b.cluster?.role === 'core';
  return (
    <Panel style={{ gap: 10 }}>
      <Heading>{`CORE · ${b.name.toUpperCase()}`}</Heading>
      <View style={st.row}>
        <View style={[st.stat, { borderColor: t.line2 }]}><Text style={[st.label, { color: t.mute }]}>WI-FI</Text><Text style={[st.big, { color: t.fg }]}>{n0(b.stat?.wifi)}</Text></View>
        <View style={[st.stat, { borderColor: t.line2 }]}><Text style={[st.label, { color: t.mute }]}>BLE</Text><Text style={[st.big, { color: t.fg }]}>{n0(b.stat?.ble)}</Text></View>
        <View style={[st.stat, { borderColor: t.line2 }]}><Text style={[st.label, { color: t.mute }]}>WI-FI PER MIN</Text><Text style={[st.big, { color: t.fg }]}>{n0(b.rate?.wifi)}</Text></View>
      </View>
      <View style={st.row}>
        {b.run ? <HudButton label="Stop" danger disabled={!up} onPress={() => stopDrive(b.address)} /> : <HudButton label="Drive" primary disabled={!up} onPress={() => startDrive(b.address)} />}
        <HudButton label="Let nodes join" disabled={!up || !core} onPress={() => sendTo(b.address, 'cluster accept')} />
      </View>
      {!core && up ? <Body mute small>This core is not set to lead a cluster, so there is no node enrollment to open.</Body> : null}
      {!fix ? <Body bad small>No GPS fix: rows arrive but are not logged until this computer or a Sigil board has a fix.</Body> : null}
      <Rule />
      <Leader label="Link" value={b.address.startsWith('usb:') ? 'USB' : 'Rune link (Bluetooth)'} />
      <Leader label="Firmware" value={String(b.info?.fw ?? '—')} />
      {b.info?.board ? <Leader label="Board" value={String(b.info.board)} /> : null}
      <Leader label="Screen / SD" value={`${b.info?.screen ? 'screen' : 'no screen'} · ${b.info?.sd ? 'SD' : 'no SD'}`} />
      <Leader label="Position from" value={fix ? fix.from : 'no fix yet'} />
      <Rule />
      <Text style={[st.label, { color: t.mute }]}>{`NODES (${nodes.length})`}</Text>
      {nodes.length === 0 ? <Body mute small>{core ? 'No nodes linked yet. Press Let nodes join, then power a node.' : 'No nodes.'}</Body> : nodes.map((x) => (
        <Leader key={x.id} label={`UMBRAVOX-${x.id}`} value={`${n0(x.rx)} records · heard ${ago(Math.max(0, Math.round((now - x.lastAt) / 1000)))}`} />
      ))}
      <Rule />
      <Text style={[st.label, { color: t.mute }]}>LOG</Text>
      {(b.log ?? []).slice(-8).map((l, i) => <Text key={i} style={[st.log, { color: t.mute }]} numberOfLines={1}>{l}</Text>)}
      {!(b.log ?? []).length ? <Body mute small>Nothing yet.</Body> : null}
    </Panel>
  );
}

const st = StyleSheet.create({
  card: { borderWidth: 1, padding: 10, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { fontFamily: SANS_BOLD, fontSize: 16 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  stat: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6, minWidth: 90 },
  label: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2 },
  big: { fontFamily: SANS_BOLD, fontSize: 20 },
  log: { fontFamily: MONO_MED, fontSize: 11 },
});
