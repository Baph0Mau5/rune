// Sub-GHz section: Flippers running the Sigil app (their CC1101: start, stop, band) and the finds they send.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Col, Heading, HudButton, Leader, Panel, Screen, Tag } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { connected, subghzCommand } from '../boards/link';
import { useLink } from '../boards/views';
import { getSubGhz, openSubGhzFolder, subscribeSubGhz, SubGhzState } from './store';
import { cancelFlipperPull, FlipperLogs, getFlipperLogs, listFlipperLogs, noteFlipperName, pullFlipperLog, pullNewFlipperLogs, subscribeFlipperLogs } from './pull';
import type { BoardLive } from '../boards/types';
import { useCapture } from '../local/views';
import { runCapture } from '../local/capture';
import { useRadios } from '../radios/views';
import { setSdrRole, useSdrRole } from '../radios/sdrrole';
import { useAdsb } from '../adsb/views';
import { coords } from '../privacy';
import { CopyCommand } from '../setupcmd';

// This computer's RTL-SDR running rtl_433 (desktop/capture.js): weather stations, TPMS, doorbells,
// meters, remotes on 315 / 433.92 / 915 MHz. It shares the dongle with ADS-B, one job at a time.
export function RtlSdrCard() {
  const t = useTheme();
  const cap = useCapture();
  const radios = useRadios();
  const role = useSdrRole();
  const ad = useAdsb();
  if (!cap.supported) return null;
  const rtl = (radios?.sdr ?? []).filter((d) => /RTL/i.test(d.name));
  const sdr = cap.sdr;
  const ours = role === 'subghz';
  const missing = /not installed/.test(sdr.error ?? '');
  const adsbOnRtl = !!ad.status?.decoders.some((d) => d.kind === 'rtlsdr' && d.state === 'running');
  const start = async () => { if (!ours) await setSdrRole('subghz'); await runCapture(true, { wifi: false, sdr: true, ble: false }); };
  const stop = () => runCapture(false, { wifi: false, sdr: true, ble: false });
  return (
    <View style={[v.card, { borderColor: sdr.running ? t.acc : sdr.error && ours ? t.bad : t.line }]}>
      <View style={v.head}>
        <Text style={[v.title, { color: t.fg }]}>{rtl.length ? rtl.map((d) => d.name).join(', ') : 'RTL-SDR (this PC)'}</Text>
        <Tag kind={sdr.running ? 'lime' : 'plain'}>{sdr.running ? 'SCANNING' : ours ? 'STOPPED' : 'ON ADS-B'}</Tag>
        <View style={{ flex: 1 }} />
        {sdr.running
          ? <HudButton danger label="Stop" disabled={cap.busy} onPress={stop} />
          : <HudButton primary label={ours ? 'Start' : 'Use for Sub-GHz'} trailing="▶" disabled={cap.busy || !rtl.length || missing} onPress={start} />}
      </View>
      {!rtl.length ? <Body mute small>No RTL-SDR plugged in.</Body> : null}
      {missing ? <View style={{ gap: 4 }}><Body bad small>rtl_433 is not installed. Install it with:</Body><CopyCommand command="sudo pacman -S rtl_433" /></View>
        : sdr.error && ours ? <Body bad small>{sdr.error}</Body> : null}
      {!ours && rtl.length ? <Body small>{adsbOnRtl ? 'Decoding ADS-B right now. ' : ''}One RTL-SDR does one job at a time: "Use for Sub-GHz" stops ADS-B on it (a HackRF keeps doing ADS-B).</Body> : null}
      <Leader label="Bands" value={sdr.freq ?? '315 / 433.92 / 915 MHz, 30 s each'} />
      <Leader label="Tuner" value={sdr.device ?? '—'} />
      <Leader label="Decodes" value={sdr.running || sdr.finds ? `${sdr.finds.toLocaleString()} this run` : '—'} />
      <Body mute small>rtl_433 decodes the protocols it knows (weather sensors, tyre pressure, meters, doorbells, remotes) and each find is stamped with Rune's GPS fix. Receive only.</Body>
    </View>
  );
}

export function useSubGhz(): SubGhzState {
  const [s, setS] = useState<SubGhzState>(getSubGhz());
  useEffect(() => subscribeSubGhz(setS), []);
  return s;
}

function useFlipperLogs(): Record<string, FlipperLogs> {
  const [s, setS] = useState(getFlipperLogs());
  useEffect(() => subscribeFlipperLogs(setS), []);
  return s;
}

const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);

// Where this Flipper's positions come from: a GPS module on its header (Dr. Where) or its Sigil board.
function gpsText(b: BoardLive): string {
  const g: any = b.gps;
  const fresh = !!g && !!b.gpsAt && Date.now() - b.gpsAt < 10000;
  if (!fresh) return 'none yet: finds are counted but not logged';
  const where = g.src === 'module' ? `GPS module on pins ${g.pins || '?'} at ${g.baud || '?'} baud` : 'its Sigil board';
  return g.fix > 0 ? `${where} · fix, ${g.sats} sats · ${coords(Number(g.lat), Number(g.lon))}` : `${where} · searching (${g.sats ?? 0} sats)`;
}

// The survey's CSV logs on the Flipper's SD card: list them, pull new or grown ones into Rune.
function SdLogs({ address, name }: { address: string; name: string }) {
  const t = useTheme();
  const all = useFlipperLogs();
  const s = all[address];
  const fresh = (s?.files ?? []).filter((f) => f.pulled == null || f.pulled < f.size);
  useEffect(() => { noteFlipperName(address, name); }, [address, name]);
  return (
    <View style={{ gap: 3, marginTop: 6 }}>
      <View style={v.head}>
        <Text style={[v.small, { color: t.acc2 }]}>SD CARD LOGS</Text>
        <View style={{ flex: 1 }} />
        <HudButton label={s?.listing ? 'Listing…' : s?.listedAt ? 'Refresh' : 'List'} onPress={() => listFlipperLogs(address, name)} />
        {fresh.length > 0 && !s?.job ? <HudButton primary label={`Pull new (${fresh.length})`} trailing="↓" onPress={() => pullNewFlipperLogs(address)} /> : null}
      </View>
      {!s ? <Body mute small>Press List to see the survey logs on the Flipper's SD card (Flipper app 0.11 or newer).</Body> : null}
      {s?.job ? (
        <View style={v.head}>
          <Body small>Pulling {s.job.name}: {s.job.size ? Math.min(100, Math.round((s.job.got / s.job.size) * 100)) : 0}% ({kb(s.job.got)}){s.queue.length ? ` · ${s.queue.length} queued` : ''}</Body>
          <HudButton danger label="Cancel" onPress={() => cancelFlipperPull(address)} />
        </View>
      ) : null}
      {s?.error ? <Body bad small>{s.error}</Body> : null}
      {s?.lastSaved && !s.job ? <Body mute small>Saved to {s.lastSaved}</Body> : null}
      {s && s.listedAt && s.files.length === 0 ? <Body mute small>No Sub-GHz logs on the card yet.</Body> : null}
      {(s?.files ?? []).slice(0, 12).map((f) => {
        const status = f.pulled == null ? 'not pulled' : f.pulled < f.size ? 'new rows' : 'pulled';
        return (
          <View key={f.name} style={v.head}>
            <Text style={[v.line, { color: status === 'pulled' ? t.mute : t.fg, flexShrink: 1 }]} numberOfLines={1}>{f.name.replace(/^subghz_|\.csv$/g, '')}  {kb(f.size)}  {status}</Text>
            <View style={{ flex: 1 }} />
            {s?.job?.name !== f.name ? <HudButton label={status === 'pulled' ? 'Pull again' : 'Pull'} onPress={() => pullFlipperLog(address, f.name)} /> : null}
          </View>
        );
      })}
      {(s?.files.length ?? 0) > 12 ? <Body mute small>{s!.files.length - 12} older logs not shown; Pull new still gets them.</Body> : null}
    </View>
  );
}

const BANDS = ['433', '900', 'Both', 'Dual'] as const;
const RADIO: Record<string, string> = {
  ext: 'board CC1101 (external)', int: "Flipper's own CC1101", dual: "both: board CC1101 on 433, Flipper's own on 900",
};
const now = (run: boolean, mhz: number, mod: string, rssi: number) => (run && mhz ? `${mhz.toFixed(2)} MHz ${mod} · ${rssi} dBm` : '—');
export const KIND_LABEL: Record<string, string> = {
  tpms: 'Tire sensors', weather: 'Weather stations', sensor: 'Door / alarm sensors', remote: 'Remotes', fob: 'Key fobs', activity: 'Strong signals (no decode)',
};
const time = (at: number) => new Date(at).toLocaleTimeString();

export function SubGhzView() {
  const t = useTheme();
  const l = useLink();
  const g = useSubGhz();
  const flippers = connected(l).filter((b) => b.kind === 'flipper');
  return (
    <Screen>
    <Panel style={{ gap: 12 }} flex={1.4}>
      <Heading>SUB-GHZ: THIS COMPUTER</Heading>
      <RtlSdrCard />
      <Heading>SUB-GHZ: FLIPPERS</Heading>
      <Body>From Flippers running the Sigil app: the CC1101 hops 315 / 433.92 MHz (433 band) or 868.35 / 915 MHz (900 band), decodes with the Flipper's protocols, and stamps each find with a GPS fix: from its Sigil board, or from a GPS module on the Flipper's header (Rabbit Labs Dr. Where; Flipper app 0.11), which also makes the Flipper a GPS source for Rune. With a module and no board the Flipper's own CC1101 does the survey. Dual (Flipper app 0.10 or newer) runs both radios at once: the board's CC1101 on 433, so set the board's antenna switch to 433, and the Flipper's own on 900. Receive only; no key codes are kept.</Body>

      {flippers.length === 0 ? (
        <Body mute>No Flipper connected. Open Apps &gt; GPIO &gt; Sigil on the Flipper, then pair and connect it on War Rig &gt; Rune Link.</Body>
      ) : flippers.map((b) => {
        const src = g.sources[b.address];
        return (
          <View key={b.address} style={[v.card, { borderColor: src?.run ? t.acc : t.line }]}>
            <View style={v.head}>
              <Text style={[v.title, { color: t.fg }]}>{b.name}</Text>
              <Tag kind={src?.run ? 'lime' : 'plain'}>{src ? (src.run ? 'SCANNING' : 'STOPPED') : 'WAITING'}</Tag>
              <View style={{ flex: 1 }} />
              {src?.run
                ? <HudButton danger label="Stop" onPress={() => subghzCommand(b.address, 'stop')} />
                : <HudButton primary label="Start" trailing="▶" onPress={() => subghzCommand(b.address, 'start')} />}
            </View>
            {!src ? <Body mute small>No Sub-GHz status yet. The Flipper app needs version 0.7 or newer.</Body> : (
              <>
                {src.err ? <Body bad small>{src.err}</Body> : null}
                {src.note ? <Body small>{src.note}</Body> : null}
                <Leader label="Radio" value={RADIO[src.radio] ?? '—'} />
                <Leader label="GPS" value={gpsText(b)} />
                {src.radio === 'dual' ? (
                  <>
                    <Leader label="Board (433)" value={now(src.run, src.mhz, src.mod, src.rssi)} />
                    <Leader label="Flipper (900)" value={now(src.run, src.mhz2, src.mod2, src.rssi2)} />
                  </>
                ) : <Leader label="Now" value={now(src.run, src.mhz, src.mod, src.rssi)} />}
                <Leader label="Finds" value={`${src.finds.toLocaleString()} heard · ${src.logged.toLocaleString()} logged${src.nofix ? ` · ${src.nofix} without GPS` : ''}`} />
                <View style={v.row}>
                  <Body mute small>Band (with a board: match its antenna switch):</Body>
                  {BANDS.map((name, i) => (
                    <HudButton key={name} primary={src.band === i} label={name} onPress={() => subghzCommand(b.address, `band ${i as 0 | 1 | 2 | 3}`)} />
                  ))}
                </View>
              </>
            )}
            <SdLogs address={b.address} name={b.name} />
          </View>
        );
      })}

    </Panel>
    <Col>
    <Panel style={{ gap: 6 }}>
      <Heading>THIS SESSION</Heading>
      <View style={v.head}>
        <View style={{ flex: 1 }} />
        <HudButton label="Open folder" trailing="↗" onPress={() => openSubGhzFolder()} />
      </View>
      {Object.keys(KIND_LABEL).map((k) => <Leader key={k} label={KIND_LABEL[k]} value={(g.counts[k] ?? 0).toLocaleString()} />)}
      <Leader label="Log file" value={g.file ?? 'starts with the first find'} />
      {g.writeError ? <Body bad small>Could not write the log: {g.writeError}</Body> : null}

    </Panel>
    <Panel flex={1.6}>
      <Heading>LATEST</Heading>
      {g.recent.length === 0 ? <Body mute>Nothing decoded yet.</Body> : (
        <View style={[v.list, { borderColor: t.line }]}>
          {g.recent.slice(0, 40).map((f, i) => (
            <Text key={i} style={[v.line, { color: f.kind === 'tpms' || f.kind === 'weather' ? t.fg : t.mute }]} numberOfLines={1}>
              {time(f.at)}  {f.kind.toUpperCase().padEnd(7)} {f.proto} {f.id}  {f.mhz.toFixed(2)} {f.mod} {f.rssi} dBm{f.info ? `  ${f.info}` : ''}
            </Text>
          ))}
        </View>
      )}
    </Panel>
    </Col>
    </Screen>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4, alignItems: 'center' },
  sub: { fontFamily: MONO_MED, fontSize: 14, letterSpacing: 0.8 },
  small: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 0.8 },
  card: { borderWidth: 2, paddingHorizontal: 14, paddingVertical: 10, gap: 3, backgroundColor: 'rgba(0,0,0,0.35)' },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 0.4 },
  list: { borderWidth: 1, backgroundColor: 'rgba(0,0,0,0.5)', padding: 10 },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
});
