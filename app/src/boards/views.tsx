// Board views: Boards (find, pair, connect; shown on War Rig > Rune Link, the one place for pairing),
// Connected boards (read-only, War Rig > Wi-Fi/Bluetooth) and Drive (start, stop, live numbers).
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Heading, HudButton, Leader, Panel, Rule, Tag } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { DriveInfo, openDrives, subscribeDrive } from './drivelog';
import { BISCUIT_FLASHER } from '../flasher/core';
import { bridgedIds, flipperGroups, hiddenDirect } from './bridge';
import {
  BoardLive, LinkState, bestFix, connectBoard, connected, disconnectBoard, getLink, givePasskey, confirmPairing, scan, sendTo, startDrive, startLink,
  stopDrive, subscribeLink,
} from './link';
import { BoardThumb } from '../profile/art';
import { SdPullLine } from './sdviews';
import { gpsState } from './gpstext';
import { artBoard, capacityText, deviceName, prettyBoard } from './names';
import { speed, useUnits } from '../units';
import { coords, mac, macTail } from '../privacy';

export function useLink(): LinkState {
  const [s, setS] = useState<LinkState>(getLink());
  useEffect(() => { startLink(); return subscribeLink(setS); }, []);
  return s;
}

function useDriveLog(): DriveInfo | null {
  const [d, setD] = useState<DriveInfo | null>(null);
  useEffect(() => subscribeDrive(setD), []);
  return d;
}

function useNow(ms = 1000) {
  const [n, setN] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setN(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return n;
}

const STATUS_TEXT: Record<string, string> = {
  off: 'not connected', connecting: 'connecting…', pairing: 'pairing…', connected: 'connected', lost: 'link lost', reconnecting: 'reconnecting…', waiting: 'not in range', error: 'error',
};
const fmtUp = (s?: number) => (s == null ? '—' : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`);
const n0 = (v?: number) => (v == null ? '—' : Math.round(v).toLocaleString());

export function gpsText(b: BoardLive): string {
  if (b.kind === 'biscuit') { const f = bestFix(); return f ? `from ${f.from}` : 'needs a Sigil board with a fix'; }
  const g = gpsState(b, Date.now());
  if (g.state === 'fix') return `${coords(b.gps!.lat, b.gps!.lon)} · ${g.sats} sats`;
  if (g.state === 'searching') return `searching · ${g.view} satellites in view`;
  return g.state === 'absent' ? 'no GPS on board' : g.state === 'silent' ? 'GPS not answering' : 'no fix yet';
}

// ---------- passkey ----------

export function PasskeyBox({ s }: { s: LinkState }) {
  const t = useTheme();
  const [code, setCode] = useState('');
  if (!s.passkeyFor) return null;
  const name = s.found.find((f) => f.address === s.passkeyFor)?.name ?? s.passkeyFor;
  if (s.passkeyNumber != null) {
    // Numeric comparison: nothing to type. Confirm here and on the board if the numbers match.
    return (
      <View style={[v.box, { borderColor: t.acc }]}>
        <Text style={[v.sub, { color: t.acc2 }]}>CONFIRM PAIRING</Text>
        {s.passkeyHint ? <Body bad small>{s.passkeyHint}</Body> : null}
        <Body>Does {name} show this number on its screen? If it does, confirm here within 30 seconds. Nothing to press on the board.</Body>
        <Text style={[v.number, { color: t.fg }]} accessibilityLabel={`Pairing number ${String(s.passkeyNumber).padStart(6, '0')}`}>{String(s.passkeyNumber).padStart(6, '0')}</Text>
        <View style={v.row}>
          <HudButton primary label="Confirm" trailing="→" onPress={() => confirmPairing(true)} />
          <HudButton label="Not the same" onPress={() => confirmPairing(false)} />
        </View>
      </View>
    );
  }
  return (
    <View style={[v.box, { borderColor: t.acc }]}>
      <Text style={[v.sub, { color: t.acc2 }]}>PAIRING CODE</Text>
      {s.passkeyHint ? <Body bad small>{s.passkeyHint}</Body> : null}
      <Body>{name} shows a 6-digit code on its screen. Type it here within 30 seconds.</Body>
      <TextInput
        value={code} onChangeText={(x) => setCode(x.replace(/\D/g, '').slice(0, 6))} autoFocus keyboardType="number-pad" maxLength={6}
        placeholder="000000" placeholderTextColor={t.mute} accessibilityLabel="Pairing code"
        onSubmitEditing={() => code.length === 6 && givePasskey(code).then(() => setCode(''))}
        style={[v.input, { color: t.fg, borderColor: t.fg }]}
      />
      <View style={v.row}>
        <HudButton primary label="Pair" trailing="→" disabled={code.length !== 6} onPress={() => givePasskey(code).then(() => setCode(''))} />
        <HudButton label="Cancel" onPress={() => { setCode(''); givePasskey(null); }} />
      </View>
    </View>
  );
}

// ---------- Rune Link dongles (Drive and War Rig overviews) ----------

/** Each Rune Link dongle Rune is using, the boards linked through it, and what it can hold. */
export function RuneLinkSection({ compact }: { compact?: boolean }) {
  const t = useTheme();
  const s = useLink();
  const dongles = s.runeLink?.links ?? [];
  if (!s.supported) return null;
  if (!dongles.length) {
    return <Body mute small>No Rune Link plugged in: boards link through this computer's Bluetooth. A Rune Link dongle (T-Dongle C5 or S3) takes the links so the computer's Bluetooth is free for scanning.</Body>;
  }
  return (
    <View style={{ gap: 10 }}>
      {dongles.map((d) => (
        <View key={d.port} style={{ gap: 3 }}>
          <View style={[v.head, { flexWrap: 'wrap' }]}>
            <Text style={[v.title, { color: t.fg, fontSize: compact ? 14 : 16 }]}>{prettyBoard(d.board)}<Text style={{ color: t.mute }}>{`  ${macTail(d.mac.replace(/:/g, '').slice(-4))}`}</Text></Text>
            <Tag kind={d.used >= d.max ? 'pink' : 'lime'}>{`${d.used}/${d.max}`}</Tag>
          </View>
          <Body mute small>{`Rune Link ${d.ver} · ${d.chip.toUpperCase()}`}</Body>
          {(d.boards ?? []).length ? (d.boards ?? []).map((x) => {
            const b = s.boards[x.address];
            const dev = b ? deviceName(b) : '';
            return <Body key={x.address} small>{`› ${b?.name ?? mac(x.address)}${dev ? `  ${dev}` : ''} · ${(STATUS_TEXT[x.state] ?? x.state).toLowerCase()}`}</Body>;
          }) : <Body mute small>No boards on this one yet.</Body>}
          <Body mute small>{capacityText(d.chip, d.max)}</Body>
        </View>
      ))}
    </View>
  );
}

// ---------- A core's nodes ----------

const ago = (sec: number) => (sec < 60 ? `${sec}s ago` : sec < 3600 ? `${Math.floor(sec / 60)}m ago` : `${Math.floor(sec / 3600)}h ago`);
/** The nodes linked to a core: a Sigil cluster core's own list, or the nodes a Biscuit hub relays rows from. */
function NodeList({ b, now }: { b: BoardLive; now: number }) {
  const nodes = Object.values(b.cnodes ?? {}).filter((x) => x.listed !== false).sort((x, y) => y.lastAt - x.lastAt);
  const sigilCore = b.cluster?.role === 'core';
  if (!nodes.length && !sigilCore) return null;
  return (
    <View style={{ gap: 2 }}>
      <Body mute small>{`NODES (${nodes.length})`}</Body>
      {nodes.length === 0 ? <Body mute small>No nodes linked yet.</Body> : nodes.map((x) => {
        const sec = Math.max(0, Math.round((now - x.lastAt) / 1000));
        const quiet = x.online === false || sec > (b.kind === 'biscuit' ? 60 : 10);
        const label = b.kind === 'biscuit' ? (x.name ? `${x.name} ${mac(x.id)}` : mac(x.id)) : `Sigil-${macTail(x.id)}`;
        const bits = [b.kind === 'biscuit' ? `${n0(x.rx)} rows relayed` : `${n0(x.rx)} records`,
          x.online === false ? 'offline' : `heard ${ago(sec)}${quiet ? ' (quiet)' : ''}`];
        if (x.batt) bits.push(`${x.batt}%`);
        if (x.fw) bits.push(`fw ${x.fw}`);
        return <Leader key={x.id} label={label} value={bits.join(' · ')} />;
      })}
      {b.kind === 'biscuit' ? <Body mute small>Nodes appear once they relay a sighting, or when the hub reports them.</Body> : null}
    </View>
  );
}

// ---------- Connected boards (War Rig > Wi-Fi/Bluetooth) ----------

/** How a connected board reaches Rune. */
function viaText(b: BoardLive, s: LinkState): string {
  if (b.address.startsWith('usb:')) return 'USB';
  const d = (s.runeLink?.links ?? []).find((x) => (x.boards ?? []).some((y) => y.address === b.address));
  return d ? `Rune Link (${prettyBoard(d.board)} ${macTail(d.mac.replace(/:/g, '').slice(-4))})` : "this computer's Bluetooth";
}

/** Boards that are connected right now, without the pairing and connecting controls (those are on Rune Link). */
export function ConnectedBoardsView() {
  const t = useTheme();
  const s = useLink();
  const now = useNow();
  if (!s.supported) {
    return <Panel><Heading>CONNECTED BOARDS</Heading><Body>Bluetooth works in the Linux desktop app for now. Phones come later.</Body></Panel>;
  }
  // Flippers are on Sub-GHz; a board on a Flipper's header shows there through its Flipper.
  const ids = bridgedIds(s);
  const live = connected(s).filter((b) => b.kind !== 'flipper' && !hiddenDirect(b, ids));
  return (
    <Panel style={{ gap: 12 }}>
      <Heading>CONNECTED BOARDS</Heading>
      {live.length === 0 ? <Body mute>No boards connected. Pair and connect them on War Rig &gt; Rune Link.</Body> : null}
      {live.map((b) => (
        <View key={b.address} style={[v.card, { borderColor: t.acc }]}>
          <View style={v.head}>
            <BoardThumb board={artBoard(b)} />
            <Text style={[v.title, { color: t.fg }]}>{b.name}{deviceName(b) ? <Text style={{ color: t.mute }}>{`  ${deviceName(b)}`}</Text> : null}</Text>
            <Tag kind="lime">CONNECTED</Tag>
            {b.run ? <Tag kind="lime">RUNNING</Tag> : null}
          </View>
          {b.info ? <Body mute small>{b.info.board} · {b.info.chip} · {b.info.role} · {b.info.fw}</Body>
            : b.kind === 'biscuit' ? <Body mute small>{b.bmodel ?? 'Biscuit'} · {b.bfw ? `firmware ${b.bfw}` : 'firmware not reported'}</Body> : null}
          {b.kind === 'biscuit' ? (
            <View style={v.head}>
              <Body mute small>Update its firmware over USB with Biscuit Shop's web flasher (Chrome, Edge or Brave).</Body>
              <HudButton label="Web flasher" trailing="↗" onPress={() => { if (typeof window !== 'undefined') window.open(BISCUIT_FLASHER, '_blank'); }} />
            </View>
          ) : null}
          <Leader label="Linked through" value={viaText(b, s)} />
          <Leader label="Wi-Fi / Bluetooth seen" value={`${n0(b.stat?.wifi)} / ${n0(b.stat?.ble)}`} />
          <Leader label="GPS" value={gpsText(b)} />
          <Leader label="Battery" value={b.batt ? (b.batt.present ? `${b.batt.pct}%${b.batt.charging ? ' charging' : ''}` : 'no battery reading') : '—'} />
          <NodeList b={b} now={now} />
        </View>
      ))}
    </Panel>
  );
}

// ---------- Boards (War Rig > Rune Link: find, pair, connect, forget) ----------

// part: "mine" = your boards (and the pairing prompt), "find" = scanning for new ones; both by default.
export function BoardsView({ part }: { part?: 'mine' | 'find' }) {
  const t = useTheme();
  const s = useLink();
  if (!s.supported) {
    return part === 'find' ? null : <Panel><Heading>PAIR AND CONNECT</Heading><Body>Bluetooth works in the Linux desktop app for now. Phones come later.</Body></Panel>;
  }
  // A board on a Flipper's GPIO header (e.g. the BFFB v2) is shown inside that Flipper's card,
  // with its own Bluetooth link as a line there, not as a card of its own.
  const ids = bridgedIds(s);
  const groups = flipperGroups(s);
  const grouped = new Set([...groups.values()].flat().map((b) => b.address));
  const mine = Object.values(s.boards).filter((b) => !grouped.has(b.address) && !hiddenDirect(b, ids));
  const others = s.found.filter((f) => !s.boards[f.address] && !hiddenDirect({ address: f.address, kind: f.kind }, ids));
  const find = (
    <>
      <Body mute small>To pair a new board, switch it on (or restart it) first: it accepts new pairings for 2 minutes after power-on. A scan runs for 2 minutes and keeps going while boards connect, so you can add several in a row. Boards with a screen show a code to type in; boards without one pair on their own. Biscuits connect without pairing, but only show up while Biscuit's phone app is not connected to them.</Body>
      <View style={v.row}>
        <HudButton primary={!s.scanning} label={s.scanning ? 'Stop scanning' : 'Scan'} onPress={() => scan(!s.scanning)} />
      </View>
      {others.length ? others.map((f) => (
        <Pressable key={f.address} onPress={() => connectBoard(f.address)} accessibilityRole="button">
          {({ hovered, focused }: any) => (
            <View style={[v.card, { borderColor: hovered || focused ? t.acc : t.line }]}>
              <View style={v.head}>
                <Text style={[v.title, { color: t.fg }]}>{f.name || mac(f.address)}</Text>
                {f.flavor === 'ghostlink' ? <Tag>{(f.maker ?? 'GhostLink').toUpperCase()}</Tag> : f.kind === 'biscuit' ? <Tag>BISCUIT</Tag> : f.paired ? <Tag kind="lime">PAIRED</Tag> : <Tag>NEW</Tag>}
                <View style={{ flex: 1 }} />
                <Body mute small>{f.rssi != null ? `${f.rssi} dBm` : 'not in range'}</Body>
              </View>
              <Body mute small>{mac(f.address)} · {f.kind === 'biscuit' || f.paired ? 'click to connect' : 'click to pair and connect'}</Body>
            </View>
          )}
        </Pressable>
      )) : <Body mute>{s.scanning ? 'Looking for Sigil boards…' : 'No other boards found yet. Press Scan.'}</Body>}
    </>
  );
  if (part === 'find') return <Panel style={{ gap: 12 }}><Heading>FIND BOARDS</Heading>{find}</Panel>;
  return (
    <Panel style={{ gap: 12 }}>
      <Heading>{part === 'mine' ? 'YOUR BOARDS' : 'PAIR AND CONNECT'}</Heading>
      {s.runeLink ? <Body small>Linked through {(s.runeLink.links?.length ?? 1) > 1 ? `${s.runeLink.links!.length} Rune Links (${s.runeLink.links!.map((x) => `${x.board} ${x.used}/${x.max}`).join(', ')})` : `Rune Link (${s.runeLink.board}, up to ${s.runeLink.max} boards)`}: this computer's Bluetooth is free for wardriving. Sigil boards pair with the Link once (it keeps its own bonds): restart a board and pair within 2 minutes of it powering on.</Body> : null}
      <Body>Every board Rune talks to is paired and connected here: Sigil boards, Biscuits and Flippers over Bluetooth, and boards on USB. Rune remembers the boards you connect and reconnects them when it starts or when a board drops out. The Wi-Fi/Bluetooth, Sub-GHz, ADS-B and LoRa pages only show what is connected.</Body>
      {s.error ? <View style={[v.warn, { borderLeftColor: t.bad }]}><Body bad>{s.error}</Body></View> : null}
      <PasskeyBox s={s} />

      {!mine.length && part === 'mine' ? <Body mute>No boards yet. Find and pair one on the right.</Body> : null}
      {mine.length ? (
        <View style={{ gap: 8 }}>
          {part ? null : <><Rule /><Text style={[v.sub, { color: t.acc2 }]}>YOUR BOARDS</Text></>}
          {mine.map((b) => (
            <View key={b.address} style={[v.card, { borderColor: b.status === 'connected' ? t.acc : t.line }]}>
              <View style={v.head}>
                <BoardThumb board={artBoard(b)} />
                <Text style={[v.title, { color: t.fg }]}>{b.name}{deviceName(b) ? <Text style={{ color: t.mute }}>{`  ${deviceName(b)}`}</Text> : null}</Text>
                <Tag kind={b.status === 'connected' ? 'lime' : b.status === 'error' || b.status === 'lost' ? 'pink' : 'plain'}>{STATUS_TEXT[b.status].toUpperCase()}</Tag>
              </View>
              {b.info ? <Body mute small>{b.info.board} · {b.info.chip} · {b.info.role} · {b.info.fw}</Body>
                : b.kind === 'biscuit' ? <Body mute small>{b.bmodel ?? 'Biscuit'} · {b.bfw ? `firmware ${b.bfw}` : 'firmware not reported'} · {mac(b.address)}</Body>
                : <Body mute small>{mac(b.address)}</Body>}
              {b.hint ? <Body mute small>{b.hint}</Body>
                : b.status === 'waiting' ? <Body mute small>Switched off or out of range. Rune connects it when it comes back.</Body>
                : b.error ? <Body bad small>{b.error}</Body> : null}
              {(groups.get(b.address) ?? []).map((d) => (
                <View key={d.address} style={[v.nested, { borderLeftColor: t.line }]}>
                  <View style={v.head}>
                    <Body small>{`${b.info?.board ?? 'Board'} on its own Bluetooth`}</Body>
                    {b.status === 'connected' ? null
                      : <Tag kind={d.status === 'connected' ? 'lime' : d.status === 'error' || d.status === 'lost' ? 'pink' : 'plain'}>{STATUS_TEXT[d.status].toUpperCase()}</Tag>}
                  </View>
                  <Body mute small>{mac(d.address)}</Body>
                  {b.status === 'connected' ? <Body mute small>Its own link is released while the Flipper carries it, so it takes no Rune Link slot. Rune connects it again if the Flipper goes away or its Sigil app closes.</Body>
                    : d.status === 'waiting' ? <Body mute small>Switched off or out of range.</Body>
                    : d.error ? <Body bad small>{d.error}</Body> : null}
                  <View style={v.row}><HudButton danger label="Forget" onPress={() => disconnectBoard(d.address, true)} /></View>
                </View>
              ))}
              <View style={v.row}>
                {b.address.startsWith('usb:') && b.status === 'off'
                  ? <HudButton primary label="Connect" onPress={() => connectBoard(b.address)} />
                  : <HudButton label="Disconnect" onPress={() => disconnectBoard(b.address)} />}
                <HudButton danger label="Forget" onPress={() => disconnectBoard(b.address, true)} />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {part ? null : <><Rule /><Text style={[v.sub, { color: t.acc2 }]}>FIND BOARDS</Text>{find}</>}
    </Panel>
  );
}

// ---------- Dragon Detector (USB) ----------
function DragonBlock({ b }: { b: BoardLive }) {
  const d = b.dragon!;
  if (d.node) {
    const n = d.node;
    return (
      <View style={{ gap: 3 }}>
        <Leader label="Mode" value={`${n.mode === 'biscuit' ? 'BISCUIT NODE' : n.mode === 'jcmk' ? 'JCMK Node' : 'node'} · ${n.phase}`} />
        <Leader label="Core" value={n.linked ? `${n.core} (linked)` : n.other && n.other !== 'NONE' ? `can't join ${n.other}` : 'searching'} />
        {n.plan ? <Leader label="Channels" value={`${n.plan}${n.dwell ? ` · ${n.dwell} ms` : ''}`} /> : null}
        <Leader label="Sent to core" value={`${(n.sent ?? 0).toLocaleString()} (${(n.wifi ?? 0).toLocaleString()} Wi-Fi, ${(n.ble ?? 0).toLocaleString()} BLE)`} />
        <Body mute small>Its finds go to the core it joins (a Biscuit shows them as node rows). Its detector is off while the node runs.</Body>
        <View style={v.row}><HudButton danger label="Stop node" onPress={() => sendTo(b.address, 'node stop')} /></View>
      </View>
    );
  }
  const fams = Object.entries(d.families).sort((x, y) => y[1] - x[1]);
  return (
    <View style={{ gap: 3 }}>
      <Leader label="Nearby devices" value={d.contacts.toLocaleString()} />
      <Leader label="Alerts" value={d.alerts.toLocaleString()} />
      <Leader label="Flagged" value={fams.length ? fams.map(([f, n]) => `${f} ${n}`).join(' · ') : 'none right now'} />
      {d.flagged.slice(0, 6).map((c) => <Body key={c.mac} small>{`${c.family}: ${c.name || mac(c.mac)} · ${c.rssi} dBm`}</Body>)}
      {d.recent.map((r, i) => <Body key={i} bad small>{`Alert: ${r.title} (×${r.count}, ${Math.round(r.last_s / 60)} min ago)`}</Body>)}
      {!d.wardrive ? <Body mute small>Detector only: this build has no GPS and SD card, so it doesn't wardrive.</Body> : null}
    </View>
  );
}

// ---------- Drive ----------

export function DriveView() {
  useUnits();
  const t = useTheme();
  const s = useLink();
  const now = useNow();
  const live = connected(s);
  const ids = bridgedIds(s);
  const shown = Object.values(s.boards).filter((b) => !hiddenDirect(b, ids));
  const all = shown.filter((b) => b.status !== 'waiting' || b.connectedAt);
  const away = shown.filter((b) => b.status === 'waiting' && !b.connectedAt);
  if (!s.supported) {
    return <Panel><Heading>DRIVE</Heading><Body>Bluetooth works in the Linux desktop app for now.</Body></Panel>;
  }
  const dl = useDriveLog();
  return (
    <Panel style={{ gap: 12 }}>
      <Heading>BOARDS</Heading>
      {all.length === 0 ? <Body>No boards connected. Pair and connect one on War Rig &gt; Rune Link first.</Body> : null}
      {s.error ? <Body bad>{s.error}</Body> : null}
      {all.some((b) => b.kind === 'biscuit') || dl ? (
        <View style={[v.card, { borderColor: dl ? t.acc : t.line }]}>
          <View style={v.head}>
            <Text style={[v.title, { color: t.fg }]}>RUNE DRIVE LOG</Text>
            <Tag kind={dl ? 'lime' : 'plain'}>{dl ? 'RECORDING' : 'IDLE'}</Tag>
            <View style={{ flex: 1 }} />
            <HudButton label="Open folder" trailing="↗" onPress={() => openDrives()} />
          </View>
          <Body mute small>Rows from Biscuits, stamped with a Sigil board's GPS, filtered for repeats, saved on this PC as WiGLE CSV. Not uploaded. Sigil boards keep their own log on their SD card.</Body>
          {dl ? (
            <>
              <Leader label="File" value={dl.file} />
              <Leader label="Rows" value={dl.rows.toLocaleString()} />
              <Leader label="Repeats left out" value={dl.skipped.toLocaleString()} />
              {dl.noFix ? <Leader label="Left out, no GPS fix" value={dl.noFix.toLocaleString()} /> : null}
            </>
          ) : null}
        </View>
      ) : null}

      {away.length ? <Body mute small>{`Not in range: ${away.map((b) => b.name).join(', ')}. Rune connects them when they come back.`}</Body> : null}

      {all.map((b) => {
        const age = b.heardAt ? Math.max(0, Math.round((now - b.heardAt) / 1000)) : null;
        const stale = b.status === 'connected' && age != null && age > 10;
        const up = b.status === 'connected';
        return (
          <View key={b.address} style={[v.card, { borderColor: up ? (b.run ? t.acc : t.line) : b.status === 'waiting' ? t.line : t.bad, gap: 6 }]}>
            <View style={v.head}>
              <Text style={[v.title, { color: t.fg }]}>{b.name}{deviceName(b) ? <Text style={{ color: t.mute }}>{`  ${deviceName(b)}`}</Text> : null}</Text>
              <Tag kind={!up ? (b.status === 'waiting' ? 'plain' : 'pink') : b.run ? 'lime' : 'plain'}>{!up ? STATUS_TEXT[b.status].toUpperCase() : b.run ? 'RUNNING' : 'STOPPED'}</Tag>
              {stale ? <Tag kind="pink">{`NO UPDATE ${age}s`}</Tag> : null}
              <View style={{ flex: 1 }} />
              {up && b.kind === 'dragon' && !b.info?.wardrive ? null : up ? (b.run
                ? <HudButton danger label="Stop" onPress={() => stopDrive(b.address)} />
                : <HudButton primary label="Start" trailing="▶" onPress={() => startDrive(b.address)} />) : null}
            </View>
            {b.error && !up ? <Body bad small>{b.error}</Body> : null}
            {up && b.run && b.sd?.on && !(b.gps && b.gps.fix > 0) ? <Body bad small>Rows are only logged with a GPS fix. Waiting for one.</Body> : null}
            {up && b.info && !b.info.sd && b.kind !== 'dragon' ? <Body bad small>No SD card: this board's finds are not being saved.</Body> : null}
            {up && b.kind === 'biscuit' && b.run && !bestFix() ? <Body bad small>No Sigil board has a GPS fix, so this Biscuit's finds are not being logged.</Body> : null}
            {up && b.dragon ? <DragonBlock b={b} /> : null}
            {b.kind === 'biscuit' && b.resumes ? <Body mute small>{`Link dropped ${b.resumes}× this drive; Rune restarted the scan each time.`}</Body> : null}
            {up && b.kind === 'biscuit' && b.bcount?.flock ? <Body bad small>{`Flock detections: ${b.bcount.flock}`}</Body> : null}
            <View style={v.stats}>
              <Big label="WI-FI SEEN" value={n0(b.stat?.wifi)} sub={b.rate ? `${n0(b.rate.wifi)}/min` : ''} />
              <Big label="BLUETOOTH" value={n0(b.stat?.ble)} sub={b.rate ? `${n0(b.rate.ble)}/min` : ''} />
              {b.kind === 'biscuit'
                ? <Big label="ROWS LOGGED" value={n0(b.logged ?? 0)} sub="in Rune's log" />
                : <Big label="ROWS LOGGED" value={n0(b.sd?.rows)} sub={b.sd ? (b.sd.state === 'ready' || b.sd.on ? `file ${b.sd.file}` : b.sd.state) : b.info && !b.info.sd ? 'no SD card' : ''} />}
            </View>
            {b.kind !== 'biscuit' ? <SdPullLine address={b.address} /> : null}
            <Leader label="GPS" value={gpsText(b)} />
            {b.gps && b.gps.fix > 0 ? <Leader label="Speed" value={speed(b.gps.spd)} /> : null}
            {b.kind !== 'biscuit' ? <Leader label="Channel" value={b.stat ? String(b.stat.ch) : '—'} /> : null}
            <Leader label="Battery" value={b.batt ? (b.batt.present ? `${b.batt.pct}%${b.batt.charging ? ' charging' : ''}` : `no battery reading (${(b.batt.mv / 1000).toFixed(2)} V)`) : '—'} />
            <Leader label={b.kind === 'biscuit' ? 'Connected for' : 'Board up'} value={fmtUp(b.stat?.up)} />
            {b.cluster ? <Leader label="Cluster" value={b.cluster.role === 'core' ? `core · ${b.cluster.nodes} nodes` : b.cluster.role === 'node' ? `node · ${b.cluster.linked ? 'linked to a core' : 'no core nearby'}` : 'standalone'} /> : null}
            <Leader label="Last heard" value={age == null ? '—' : `${age}s ago`} />
            {up ? <NodeList b={b} now={now} /> : null}
          </View>
        );
      })}

      {all.length ? (
        <View style={{ gap: 4 }}>
          <Rule />
          <Text style={[v.sub, { color: t.mute }]}>EVENTS</Text>
          <ScrollView style={[v.log, { borderColor: t.line }]} contentContainerStyle={{ padding: 10 }}>
            {all.flatMap((b) => b.log.slice(-20).map((l, i) => <Text key={b.address + i} style={[v.logLine, { color: t.mute }]}>{b.name} {l}</Text>))}
          </ScrollView>
        </View>
      ) : null}
    </Panel>
  );
}

function Big({ label, value, sub }: { label: string; value: string; sub: string }) {
  const t = useTheme();
  return (
    <View style={v.big}>
      <Text style={[v.bigLabel, { color: t.mute }]}>{label}</Text>
      <Text style={[v.bigValue, { color: t.fg }]}>{value}</Text>
      <Text style={[v.bigLabel, { color: t.acc }]}>{sub || ' '}</Text>
    </View>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  sub: { fontFamily: MONO_MED, fontSize: 14, letterSpacing: 0.8 },
  card: { borderWidth: 2, paddingHorizontal: 14, paddingVertical: 10, gap: 3, backgroundColor: 'rgba(0,0,0,0.35)' },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 0.4 },
  box: { borderWidth: 2, padding: 14, gap: 8, backgroundColor: 'rgba(200,255,46,0.06)' },
  number: { fontFamily: MONO_MED, fontSize: 34, letterSpacing: 8, fontVariant: ['tabular-nums'] },
  input: { fontFamily: MONO_MED, fontSize: 28, letterSpacing: 8, borderWidth: 2, paddingHorizontal: 12, paddingVertical: 6, width: 220 },
  nested: { borderLeftWidth: 2, paddingLeft: 10, marginTop: 6, gap: 2 },
  warn: { borderLeftWidth: 4, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: 'rgba(255,36,110,0.07)' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 4 },
  big: { flexGrow: 1, minWidth: 150, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', padding: 10 },
  bigLabel: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  bigValue: { fontFamily: MONO_MED, fontSize: 30, fontVariant: ['tabular-nums'] },
  log: { maxHeight: 180, borderWidth: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  logLine: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
});
