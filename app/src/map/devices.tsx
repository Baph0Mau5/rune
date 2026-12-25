// Map tab, right side: every capture device (connected boards, Flippers, this computer, its RTL-SDR,
// and anything that captured earlier this session), whether it is shown on the map, what it has
// captured, and its settings: the same controls as its own page, in one place.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, HudButton, Leader, Tag } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { connected, sendTo, startDrive, stopDrive, subghzCommand } from '../boards/link';
import { claimBoard } from '../boards/claims';
import { useLink } from '../boards/views';
import type { BoardLive } from '../boards/types';
import { useSubGhz } from '../subghz/views';
import { RtlSdrCard } from '../subghz/views';
import { BoardCard, useBoardLora } from '../lora/views';
import { useCapture } from '../local/views';
import { captureRunning, runCapture } from '../local/capture';
import { useRadios } from '../radios/views';
import { CapKind, CaptureState, KIND_COLOR, KIND_LABEL, LOCAL_SRC } from './captures';

// Boards built to listen to LoRa only (no Wi-Fi or Bluetooth scanning, by the owner's rule).
const LORA_ONLY_BOARDS = ['heltec-wifi-lora32-v4'];
export const SDR_SRC = 'local-sdr';

export type Device = { src: string; name: string; kind: 'sigil' | 'lora' | 'biscuit' | 'flipper' | 'dragon' | 'pc' | 'sdr' | 'gone'; board?: BoardLive };

/** Every device worth listing: live ones first, then ones that captured earlier this session. */
export function useDevices(caps: CaptureState): Device[] {
  const l = useLink();
  const cap = useCapture();
  const radios = useRadios();
  const lora = useBoardLora();
  const out: Device[] = [];
  for (const b of connected(l)) {
    const loraOnly = LORA_ONLY_BOARDS.includes(b.info?.board ?? '') || (!!lora.stats[b.address] && b.info?.board == null);
    out.push({ src: b.address, name: b.name, board: b,
      kind: b.kind === 'flipper' ? 'flipper' : b.kind === 'biscuit' ? 'biscuit' : b.kind === 'dragon' ? 'dragon' : loraOnly ? 'lora' : 'sigil' });
  }
  if (cap.supported) out.push({ src: LOCAL_SRC, name: 'This computer', kind: 'pc' });
  if (cap.supported && (radios?.sdr ?? []).some((d) => /RTL/i.test(d.name))) out.push({ src: SDR_SRC, name: 'RTL-SDR (this PC)', kind: 'sdr' });
  for (const s of Object.values(caps.sources)) if (!out.some((d) => d.src === s.src)) out.push({ src: s.src, name: s.name, kind: 'gone' });
  return out;
}

const kinds: CapKind[] = ['wifi', 'ble', 'subghz', 'lora'];

function Counts({ caps, src }: { caps: CaptureState; src: string }) {
  const t = useTheme();
  const s = caps.sources[src];
  if (!s) return <Text style={[v.mono, { color: t.mute }]}>nothing captured yet</Text>;
  const parts = kinds.filter((k) => s.counts[k]).map((k) => (
    <Text key={k} style={{ color: KIND_COLOR[k] }}>{`${s.counts[k].toLocaleString()} ${KIND_LABEL[k]}  `}</Text>
  ));
  return <Text style={[v.mono, { color: t.mute }]}>{parts.length ? parts : 'nothing on the map yet'}{s.noFix ? `${s.noFix.toLocaleString()} without a position` : ''}</Text>;
}

// Sigil board: start/stop, which radios scan, and the Wi-Fi band.
function SigilSettings({ b }: { b: BoardLive }) {
  const band = b.info?.band ?? '';
  const scan = (wifi: boolean, ble: boolean) => (claimBoard(b.address), sendTo(b.address, JSON.stringify({ cmd: 'scan', wifi, ble })));
  return (
    <View style={{ gap: 6 }}>
      <View style={v.row}>
        {b.run ? <HudButton danger label="Stop" onPress={() => stopDrive(b.address)} /> : <HudButton primary label="Start" trailing="▶" onPress={() => startDrive(b.address)} />}
        <HudButton label="Wi-Fi + Bluetooth" onPress={() => scan(true, true)} />
        <HudButton label="Wi-Fi only" onPress={() => scan(true, false)} />
        <HudButton label="Bluetooth only" onPress={() => scan(false, true)} />
      </View>
      <View style={v.row}>
        <Body mute small>Wi-Fi band:</Body>
        {(b.info?.['5g'] ? ['2g4', '5g', 'dual'] : ['2g4']).map((x) => (
          <HudButton key={x} primary={band === x} label={x === '2g4' ? '2.4 GHz' : x === '5g' ? '5 GHz' : 'Dual'}
            onPress={() => sendTo(b.address, JSON.stringify({ cmd: 'band', v: x })).then(() => sendTo(b.address, 'info'))} />
        ))}
      </View>
      {b.stat ? <Leader label="Seen" value={`${b.stat.wifi.toLocaleString()} Wi-Fi · ${b.stat.ble.toLocaleString()} Bluetooth · ch ${b.stat.ch}`} /> : null}
      {b.gps ? <Leader label="GPS" value={b.gps.fix > 0 ? `${b.gps.sats} sats` : 'searching'} /> : null}
      <Body mute small>Pressing a radio button starts the board with only those radios. The band is saved on the board.</Body>
    </View>
  );
}

const SUB_BANDS = ['433', '900', 'Both', 'Dual'] as const;
function FlipperSettings({ b }: { b: BoardLive }) {
  const g = useSubGhz();
  const src = g.sources[b.address];
  return (
    <View style={{ gap: 6 }}>
      <View style={v.row}>
        {src?.run ? <HudButton danger label="Stop" onPress={() => subghzCommand(b.address, 'stop')} />
          : <HudButton primary label="Start" trailing="▶" onPress={() => subghzCommand(b.address, 'start')} />}
        <Body mute small>Band:</Body>
        {SUB_BANDS.map((name, i) => <HudButton key={name} primary={src?.band === i} label={name} onPress={() => subghzCommand(b.address, `band ${i as 0 | 1 | 2 | 3}`)} />)}
      </View>
      {src ? <Leader label="Finds" value={`${src.finds.toLocaleString()} heard · ${src.logged.toLocaleString()} logged`} /> : <Body mute small>No Sub-GHz status yet (Flipper app 0.7 or newer).</Body>}
    </View>
  );
}

function BiscuitSettings({ b }: { b: BoardLive }) {
  return (
    <View style={v.row}>
      {b.run ? <HudButton danger label="Stop" onPress={() => stopDrive(b.address)} /> : <HudButton primary label="Start" trailing="▶" onPress={() => startDrive(b.address)} />}
      {b.bcount ? <Body mute small>{`${b.bcount.wifi.toLocaleString()} Wi-Fi · ${b.bcount.ble.toLocaleString()} Bluetooth`}</Body> : null}
    </View>
  );
}

function PcSettings() {
  const cap = useCapture();
  const on = cap.wifi.running || cap.ble.running;
  return (
    <View style={{ gap: 6 }}>
      <View style={v.row}>
        {on ? <HudButton danger label="Stop" disabled={cap.busy} onPress={() => runCapture(false, { wifi: true, sdr: false, ble: true })} />
          : <HudButton primary label="Start Wi-Fi + Bluetooth" trailing="▶" disabled={cap.busy} onPress={() => runCapture(true, { wifi: true, sdr: false, ble: true })} />}
        {captureRunning(cap) ? null : <Body mute small>Uses this computer's capture adapter and Bluetooth (War Rig &gt; Wi-Fi/Bluetooth).</Body>}
      </View>
      {cap.error ? <Body bad small>{cap.error}</Body> : null}
      <Leader label="Wi-Fi" value={cap.wifi.running ? `${cap.wifi.mode ?? ''} on ${cap.wifi.iface ?? '—'}` : cap.wifi.error ?? 'stopped'} />
      <Leader label="Bluetooth" value={cap.ble.running ? `scanning on ${cap.ble.name ?? cap.ble.adapter ?? '—'}` : cap.ble.off ? 'scanning off' : cap.ble.error ?? 'stopped'} />
    </View>
  );
}

export function DeviceRow({ d, caps, shown, open, onToggle, onSolo, onOpen }: {
  d: Device; caps: CaptureState; shown: boolean; open: boolean; onToggle: () => void; onSolo: () => void; onOpen: () => void;
}) {
  const t = useTheme();
  const lora = useBoardLora();
  const live = d.kind !== 'gone';
  const running = d.board?.run;
  const label = { sigil: 'SIGIL', lora: 'LORA', biscuit: 'BISCUIT', flipper: 'FLIPPER', dragon: 'DRAGON', pc: 'THIS PC', sdr: 'SDR', gone: 'OFFLINE' }[d.kind];
  return (
    <View style={[v.card, { borderColor: open ? t.acc : t.line, opacity: shown ? 1 : 0.55 }]}>
      {/* Name on its own line, then the tag and buttons: the panel is narrow on a Steam Deck or uConsole. */}
      <View style={v.head}>
        <Pressable onPress={onToggle} accessibilityRole="checkbox" accessibilityState={{ checked: shown }} style={[v.box, { borderColor: t.acc, backgroundColor: shown ? t.acc : 'transparent' }]} />
        <Pressable onPress={onOpen} style={{ flex: 1, minWidth: 0 }} accessibilityRole="button">
          <Text style={[v.title, { color: t.fg }]} numberOfLines={2}>{d.name}</Text>
        </Pressable>
        <Tag kind={running ? 'lime' : live ? 'plain' : 'pink'}>{label}</Tag>
      </View>
      <View style={v.row}>
        <HudButton label="Only" onPress={onSolo} />
        <HudButton label={open ? 'Close' : 'Settings'} onPress={onOpen} />
      </View>
      <Counts caps={caps} src={d.src} />
      {open ? (
        <View style={{ gap: 8, paddingTop: 4 }}>
          {d.kind === 'sigil' && d.board ? <SigilSettings b={d.board} /> : null}
          {(d.kind === 'sigil' || d.kind === 'lora') && lora.stats[d.src] ? <BoardCard st={lora.stats[d.src]} /> : null}
          {d.kind === 'lora' && !lora.stats[d.src] ? <Body mute small>Waiting for the board's LoRa settings…</Body> : null}
          {d.kind === 'flipper' && d.board ? <FlipperSettings b={d.board} /> : null}
          {d.kind === 'biscuit' && d.board ? <BiscuitSettings b={d.board} /> : null}
          {d.kind === 'pc' ? <PcSettings /> : null}
          {d.kind === 'sdr' ? <RtlSdrCard /> : null}
          {d.kind === 'dragon' ? <Body mute small>Dragon Detector has no capture settings here.</Body> : null}
          {d.kind === 'gone' ? <Body mute small>Not connected now: its captures from this session stay on the map.</Body> : null}
        </View>
      ) : null}
    </View>
  );
}

const v = StyleSheet.create({
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 8, gap: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { fontFamily: MONO_MED, fontSize: 14, letterSpacing: 0.4 },
  mono: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
  box: { width: 16, height: 16, borderWidth: 2 },
});
