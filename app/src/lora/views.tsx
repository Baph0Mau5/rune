// LoRa section: Sigil boards with an SX1262 (Heltec V4, T-Deck...) and their settings, every mesh node
// they hear, and this computer's own receiver (LoRa Tunnel on the uConsole AIO v2).
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Col, Heading, HudButton, Leader, Panel, Screen, Tag } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { getLora, LoraNode, LoraState, loraLive, runLora, subscribeLora } from './store';
import { BoardLoraNode, BoardLoraState, BoardLoraStat, getBoardLora, LOCK_PRESETS, loraBoards, loraDual, loraLock, loraNodes, loraRefresh, loraSurvey, MC_PRESETS, MT_PRESETS, NET_LABEL, openLoraFolder, subscribeBoardLora } from './boards';
import { coords } from '../privacy';
import { logDir } from '../logroot';

export function useBoardLora(): BoardLoraState {
  const [s, setS] = useState<BoardLoraState>(getBoardLora());
  useEffect(() => subscribeBoardLora(setS), []);
  return s;
}

export function useLora(): LoraState {
  const [s, setS] = useState<LoraState>(getLora());
  useEffect(() => subscribeLora(setS), []);
  return s;
}

const ago = (sec?: number) => {
  if (!sec) return '—';
  const d = Math.max(0, Date.now() / 1000 - sec);
  return d < 60 ? `${d.toFixed(0)}s ago` : d < 3600 ? `${(d / 60).toFixed(0)}m ago` : `${(d / 3600).toFixed(1)}h ago`;
};
const mhz = (hz?: number) => (hz ? `${(hz / 1e6).toFixed(3)} MHz` : '');
const nodeName = (n: LoraNode) => n.short_name && n.name ? `${n.name} (${n.short_name})` : n.name || n.short_name || n.id;

/** One line for the header counter and the HUD status rows: board nodes plus this computer's. */
export function loraSummary(s: LoraState): { value: string; state: string } {
  const b = getBoardLora(), boards = loraBoards(b);
  if (boards.length || b.nodes.length) {
    const pc = loraLive(s) ? s.status!.node_count : 0;
    return { value: String(b.nodes.length + pc), state: `${boards.length} board${boards.length === 1 ? '' : 's'} listening${pc ? ' + this PC' : ''}` };
  }
  if (!s.supported) return { value: '—', state: 'not on this device' };
  if (s.installed === false) return { value: '—', state: 'receiver not installed' };
  if (loraLive(s)) return { value: String(s.status!.node_count), state: `listening · ${s.status!.profile?.label ?? ''}` };
  if (s.status?.state === 'error' && s.active === 'active') return { value: '—', state: 'error' };
  return { value: '—', state: s.active === 'activating' ? 'starting' : 'stopped' };
}

const agoMs = (at: number) => { const d = Math.max(0, (Date.now() - at) / 1000); return d < 60 ? `${d.toFixed(0)}s ago` : d < 3600 ? `${(d / 60).toFixed(0)}m ago` : `${(d / 3600).toFixed(1)}h ago`; };

// What the board's radio is doing, in words.
function modeText(st: BoardLoraStat) {
  if (st.lock === 'dual') return `Dual: ${st.dual ? `${st.dual[0]} (MeshCore) + ${st.dual[1]} (Meshtastic)` : 'MeshCore + Meshtastic'}`;
  if (st.lock === 'survey') return 'Survey: every preset in turn';
  return `Locked on ${st.lock}`;
}

export function BoardCard({ st }: { st: BoardLoraStat }) {
  const t = useTheme();
  const [mc, setMc] = useState(st.dual?.[0] ?? 'SOCAL');
  const [mt, setMt] = useState(st.dual?.[1] ?? 'LONGFAST');
  useEffect(() => { if (st.dual) { setMc(st.dual[0]); setMt(st.dual[1]); } }, [st.dual?.[0], st.dual?.[1]]);
  const fresh = Date.now() - st.at < 40000;
  const mode = st.lock === 'dual' ? 'dual' : st.lock === 'survey' ? 'survey' : 'lock';
  return (
    <View style={[v.card, { borderColor: fresh ? t.acc : t.line }]}>
      <View style={v.head}>
        <Text style={[v.title, { color: t.fg }]} numberOfLines={1}>{st.name}</Text>
        <Tag kind={fresh ? 'lime' : 'plain'}>{fresh ? 'LISTENING' : 'NO REPLY'}</Tag>
        <View style={{ flex: 1 }} />
        <HudButton label="Refresh" onPress={() => { loraRefresh(st.address); loraNodes(st.address); }} />
      </View>
      <Leader label="Mode" value={modeText(st)} />
      <Leader label="Now" value={`${st.on} · ${st.freq.toFixed(3)} MHz · SF${st.sf}`} />
      <Leader label="Packets" value={`${st.pkts.toLocaleString()} decoded · ${st.crc.toLocaleString()} bad · ${st.nodes} nodes on the board`} />
      <Leader label="Radio" value={`${st.chip}${st.pkts ? ` · last ${st.lastRssi} dBm` : ''}`} />
      <View style={v.row}>
        <Body mute small>Listen:</Body>
        <HudButton primary={mode === 'dual'} label="Dual" onPress={() => loraDual(st.address, mc, mt)} />
        <HudButton primary={mode === 'survey'} label="Survey" onPress={() => loraSurvey(st.address)} />
      </View>
      <View style={v.row}>
        <Body mute small>Dual, MeshCore:</Body>
        {MC_PRESETS.map((p) => <HudButton key={p} primary={mode === 'dual' && mc === p} label={p} onPress={() => { setMc(p); loraDual(st.address, p, mt); }} />)}
      </View>
      <View style={v.row}>
        <Body mute small>Dual, Meshtastic:</Body>
        {MT_PRESETS.map((p) => <HudButton key={p} primary={mode === 'dual' && mt === p} label={p} onPress={() => { setMt(p); loraDual(st.address, mc, p); }} />)}
      </View>
      <View style={v.row}>
        <Body mute small>Lock on one:</Body>
        {LOCK_PRESETS.map((p) => <HudButton key={p} primary={mode === 'lock' && st.lock === p} label={p} onPress={() => loraLock(st.address, p)} />)}
      </View>
      <Body mute small>Saved on the board. Dual hears both networks at once; a lock hears one preset best; survey visits every preset (each gets a slice of the time). Receive only.</Body>
    </View>
  );
}

function NodeRow({ n }: { n: BoardLoraNode }) {
  const t = useTheme();
  const recent = Date.now() - n.last < 60000;
  return (
    <View style={[v.node, { borderColor: t.line }]}>
      <View style={v.head}>
        <Text style={[v.name, { color: recent ? t.fg : t.mute }]} numberOfLines={1}>{n.name || (n.net === 'mt' ? `!${n.id}` : n.id.toUpperCase())}</Text>
        <Tag kind={n.lat != null ? 'lime' : 'plain'}>{NET_LABEL[n.net].toUpperCase()}</Tag>
        <View style={{ flex: 1 }} />
        <Text style={[v.mono, { color: t.mute }]}>{n.rssi} dBm · {n.snr.toFixed(1)} dB</Text>
      </View>
      <Text style={[v.mono, { color: t.mute }]} numberOfLines={1}>
        {[`${n.pkts}×`, `${n.hops} hop${n.hops === 1 ? '' : 's'}`, n.preset, n.lat != null ? `at ${coords(n.lat, n.lon!, 4)}` : n.heardLat != null ? 'no position: mapped where heard' : 'no position', n.from, agoMs(n.last)].filter(Boolean).join(' · ')}
      </Text>
      {n.text ? <Text style={[v.mono, { color: t.fg }]} numberOfLines={2}>“{n.text}”</Text> : null}
    </View>
  );
}

export function LoraView() {
  const b = useBoardLora();
  const boards = loraBoards(b);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(i); }, []);
  const withPos = b.nodes.filter((n) => n.lat != null).length;
  return (
    <Screen>
      <Panel style={{ gap: 12 }} flex={1.2}>
        <Heading>LORA BOARDS</Heading>
        <Body>Sigil boards with a LoRa radio (Heltec V4, T-Deck, Wio Tracker) listening for Meshtastic, MeshCore and LoRaWAN. They connect on War Rig &gt; Rune Link like any board and listen all the time; every node they hear is listed here and put on the Drive map.</Body>
        {boards.length === 0 ? <Body mute>No LoRa board connected. Connect one on War Rig &gt; Rune Link (a board without a LoRa radio does not show here).</Body>
          : boards.map((st) => <BoardCard key={st.address} st={st} />)}
        <ThisPcLora />
      </Panel>
      <Col>
        <Panel style={{ gap: 6 }}>
          <Heading>{`NODES · ${b.nodes.length} HEARD · ${withPos} WITH A POSITION`}</Heading>
          <View style={v.row}>
            <HudButton label="LoRa logs folder" trailing="↗" onPress={() => openLoraFolder()} />
            <Body mute small>{b.file ? `Saving to ${logDir('lora')}/${b.file}` : `Saved to ${logDir('lora')}/ as nodes are heard.`}</Body>
          </View>
          {b.writeError ? <Body bad small>{b.writeError}</Body> : null}
          {b.nodes.length === 0 ? <Body mute>Nothing heard yet. Meshtastic nodes announce themselves every 15 minutes to 3 hours; text and position packets come in between.</Body>
            : b.nodes.slice(0, 150).map((n) => <NodeRow key={n.key} n={n} />)}
        </Panel>
      </Col>
    </Screen>
  );
}

// This computer's own LoRa receiver (the uConsole AIO v2), shown under the boards when there is one.
function ThisPcLora() {
  const t = useTheme();
  const s = useLora();
  if (!s.supported || s.installed === false) return null;
  const st = s.status;
  const live = loraLive(s);
  const running = s.active === 'active' || s.active === 'activating';
  const err = s.error || (running && st?.state === 'error' ? st.error : null);
  return (
    <View style={{ gap: 12 }}>
      <Heading>THIS COMPUTER</Heading>
      <Body>The uConsole AIO v2's SX1262, listening with LoRa Tunnel's engine (ValleyTech, MIT): Meshtastic and MeshCore packets are decoded with the public keys and the ones in its config, and every node is stamped with the GPS fix. It only transmits when you turn on Transmit in SIGINT &gt; Mesh to send messages. Meshtastic is stopped while it listens.</Body>

      {(
        <View style={[v.card, { borderColor: live ? t.acc : err ? t.bad : t.line }]}>
          <View style={v.head}>
            <Text style={[v.title, { color: t.fg }]}>AIO v2 SX1262</Text>
            <Tag kind={live ? 'lime' : err ? 'pink' : 'plain'}>{live ? 'LISTENING' : err ? 'ERROR' : running ? 'STARTING' : 'STOPPED'}</Tag>
            <View style={{ flex: 1 }} />
            {running
              ? <HudButton danger label="Stop" disabled={s.busy} onPress={() => runLora(false)} />
              : <HudButton primary label="Listen" trailing="▶" disabled={s.busy} onPress={() => runLora(true)} />}
          </View>
          {err ? <Body bad small>{err}</Body> : null}
          <Leader label="Now" value={st?.profile && running ? `${st.profile.label} · ${mhz(st.profile.frequency_hz)} · SF${st.profile.spreading_factor}` : '—'} />
          <Leader label="Plan" value={st ? `${st.region} · ${st.mode} · ${st.plan.join(', ') || '—'}` : '—'} />
          <Leader label="Packets" value={st ? `${(st.counters.received ?? 0).toLocaleString()} heard · ${(st.counters.decoded ?? 0).toLocaleString()} decoded · ${(st.counters.encrypted ?? 0).toLocaleString()} encrypted` : '—'} />
          <Leader label="Nodes" value={st ? `${st.node_count}${Object.keys(st.by_protocol).length ? ' · ' + Object.entries(st.by_protocol).map(([p, n]) => `${n} ${p}`).join(' · ') : ''}` : '—'} />
          <Leader label="GPS" value={st?.gps?.status === 'fix' ? `fix (${st.gps.source})` : st?.gps?.status ?? '—'} />
          <Leader label="Radio" value={live && st?.radio?.chip_mode ? `${st.radio.chip_mode} · noise ${st.radio.noise_floor_dbm?.toFixed(0)} dBm · peak ${st.radio.rssi_peak_dbm?.toFixed(0)} dBm` : live ? 'no health data yet (update with install-uconsole.sh)' : '—'} />
          {live && st?.radio ? <Leader label="Radio errors" value={[st.radio.device_errors?.length ? st.radio.device_errors.join(', ') : 'none', st.radio.rx_restarts ? `${st.radio.rx_restarts} RX restarts` : null, st.radio.header_errors ? `${st.radio.header_errors} header errors` : null].filter(Boolean).join(' · ')} /> : null}
          <Body mute small>Region, presets and channel keys: ~/.config/lora-tunnel/config.json. Sessions: ~/LoRaTunnel.</Body>
        </View>
      )}

      {st && st.nodes.length ? (
        <View style={{ gap: 6 }}>
          {st.nodes.slice(0, 80).map((n) => (
            <View key={`${n.protocol}:${n.id}`} style={[v.node, { borderColor: t.line }]}>
              <View style={v.head}>
                <Text style={[v.name, { color: t.fg }]} numberOfLines={1}>{nodeName(n)}</Text>
                <Tag>{n.protocol.toUpperCase()}</Tag>
                <View style={{ flex: 1 }} />
                <Text style={[v.mono, { color: t.mute }]}>{n.rssi != null ? `${n.rssi.toFixed(0)} dBm` : ''}{n.snr != null ? ` · ${n.snr.toFixed(1)} dB` : ''}</Text>
              </View>
              <Text style={[v.mono, { color: t.mute }]} numberOfLines={1}>
                {[n.hardware_name || n.node_type, `${n.count}×`, n.hops != null ? `${n.hops} hop${n.hops === 1 ? '' : 's'}` : null, n.position ? 'reports position' : null, ago(n.last_seen)].filter(Boolean).join(' · ')}
              </Text>
              {n.last_text ? <Text style={[v.mono, { color: t.fg }]} numberOfLines={2}>“{n.last_text}”</Text> : null}
            </View>
          ))}
        </View>
      ) : live ? <Body mute>No nodes heard yet. LongFast traffic can be minutes apart; an antenna on the AIO's LoRa port helps.</Body> : null}
    </View>
  );
}

const v = StyleSheet.create({
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 12, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 0.6 },
  node: { borderBottomWidth: 1, paddingVertical: 6, gap: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  name: { fontFamily: MONO_MED, fontSize: 14, flexShrink: 1 },
  mono: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
});
