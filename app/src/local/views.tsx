// This computer's own capture: the card on Wi-Fi > This PC (and the hook the Drive page uses).
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Check, HudButton, Leader, Tag } from '../hudkit';
import { MONO_MED, useTheme } from '../ui';
import { BtRoles, btRoles, CaptureState, captureRunning, getCapture, runCapture, setBtRoles, subscribeCapture } from './capture';
import { useLink } from '../boards/views';
import { SetupCommand } from '../setupcmd';

export function useCapture(): CaptureState {
  const [s, setS] = useState<CaptureState>(getCapture());
  useEffect(() => subscribeCapture(setS), []);
  return s;
}

export function wifiModeText(s: CaptureState): string {
  if (s.wifi.mode === 'monitor') return 'monitor mode (Rune helper): every channel';
  if (s.wifi.mode === 'scan') return 'NetworkManager scans (signal approximate)';
  return s.helperInstalled ? 'monitor mode (Rune helper)' : 'NetworkManager scans (install-wifi.sh adds monitor mode)';
}

export function CaptureCard() {
  const t = useTheme();
  const s = useCapture();
  if (!s.supported) return null;
  const on = captureRunning(s);
  const st = s.wifi.status;
  const err = s.error || s.wifi.error || s.sdr.error;
  return (
    <View style={[v.card, { borderColor: on ? t.acc : err ? t.bad : t.line }]}>
      <View style={v.head}>
        <Text style={[v.title, { color: t.fg }]}>Rune capture</Text>
        <Tag kind={on ? 'lime' : err ? 'pink' : 'plain'}>{on ? 'CAPTURING' : err ? 'ERROR' : 'STOPPED'}</Tag>
        <View style={{ flex: 1 }} />
        {on
          ? <HudButton danger label="Stop" disabled={s.busy} onPress={() => runCapture(false)} />
          : <HudButton primary label="Start capture" trailing="▶" disabled={s.busy} onPress={() => runCapture(true)} />}
      </View>
      <Body small>Rune's own capture, no Kismet: Wi-Fi from the USB adapter, Bluetooth from the adapter chosen below and sensors from the RTL-SDR, every row stamped with this computer's GPS and written to the drive log (WiGLE CSV).</Body>
      {err ? <Body bad small>{err}</Body> : null}
      {err && /install-wifi\.sh/.test(err) ? <SetupCommand name="install-wifi" command={err.match(/run (sudo bash \S*install-wifi\.sh)/)?.[1] ?? 'sudo bash install-wifi.sh'} /> : null}
      <Leader label="Wi-Fi" value={s.wifi.running ? `${s.wifi.iface ?? ''} · ${wifiModeText(s)}` : wifiModeText(s)} />
      {s.wifi.running && st?.channels ? <Leader label="Hopping" value={`${st.channels} channels · ${st.dwell_ms} ms each · now ch ${st.ch ?? '—'}`} /> : null}
      <Leader label="Networks" value={`${s.seen.toLocaleString()} seen · ${s.logged.toLocaleString()} logged${s.noFix ? ` · ${s.noFix} without GPS` : ''}`} />
      <Leader label="SDR" value={s.sdr.running ? `rtl_433 · ${s.sdr.freq ?? ''} · ${s.sdr.finds} decodes` : 'rtl_433 (315 / 433.92 / 915 MHz)'} />
      <Leader label="Bluetooth" value={s.ble.running ? `${s.ble.name}${s.ble.fallback ? ' (while Wi-Fi runs)' : ''} · ${s.bleSeen.toLocaleString()} seen · ${s.bleLogged.toLocaleString()} logged${s.ble.restarts ? ` · ${s.ble.restarts} restarts` : ''}` : s.ble.off ? 'scanning off (choose below)' : 'scans with the adapter chosen below'} />
    </View>
  );
}

/** Which Bluetooth adapter links to boards and which one wardrive-scans (or none). */
export function BluetoothRolesCard() {
  const t = useTheme();
  const lk = useLink();
  const [r, setR] = useState<BtRoles | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [boardChanged, setBoardChanged] = useState(false);
  useEffect(() => { btRoles()?.then(setR).catch((e: any) => setErr(String(e?.message ?? e))); }, []);
  if (!r) return err ? <Body bad small>{err}</Body> : null;
  const choose = async (roles: { board?: string; scan?: string; avoidReset?: boolean }) => {
    setErr(null);
    try { const n = await setBtRoles(roles); if (n) setR(n); if (roles.board && roles.board !== r.boardAdapterInUse) setBoardChanged(true); }
    catch (e: any) { setErr(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  };
  const label = (a: { name: string; usb: boolean }) => `${a.name} (${a.usb ? 'USB' : 'built in'})`;
  const scanShared = r.adapters.find((a) => a.sharesWifiCapture && a.address === r.scanAdapter);
  const boardShared = r.adapters.find((a) => a.sharesWifiCapture && a.address === r.boardAdapter);
  const hasAlt = r.adapters.some((a) => !a.sharesWifiCapture);
  return (
    <View style={[v.card, { borderColor: t.line }]}>
      <View style={v.head}><Text style={[v.title, { color: t.fg }]}>Bluetooth</Text></View>
      {r.adapters.length === 0 ? <Body mute small>No Bluetooth adapter. Is Bluetooth switched on?</Body> : (
        <>
          <Body small mute>Boards link with:</Body>
          {lk.runeLink ? <Body small>Rune Link ({lk.runeLink.board}) while it is plugged in. Without it:</Body> : null}
          <View style={v.row}>
            {r.adapters.map((a) => <HudButton key={a.address} primary={!lk.runeLink && a.address === r.boardAdapter} label={label(a)} onPress={() => choose({ board: a.address })} />)}
          </View>
          <Body small mute>Wardrive scan with:</Body>
          <View style={v.row}>
            {r.adapters.map((a) => <HudButton key={a.address} primary={a.address === r.scanAdapter} label={label(a)} onPress={() => choose({ scan: a.address })} />)}
            <HudButton primary={r.scanAdapter === 'off'} label="Off" onPress={() => choose({ scan: 'off' })} />
          </View>
          {r.scanAdapter !== 'off' && r.scanAdapter === r.boardAdapter ? <Body small mute>Same adapter for both: scanning can slow board connections down.</Body> : null}
          {scanShared ? (
            <>
              <Body small mute>{scanShared.name} is the Bluetooth half of the Wi-Fi capture card: while both capture, the card resets every 30-50 s and loses a few seconds of Wi-Fi and Bluetooth each time (Rune reconnects by itself).</Body>
              {hasAlt ? <Check checked={r.avoidReset} onChange={(on) => choose({ avoidReset: on })} label="While Wi-Fi capture runs, scan Bluetooth with the built-in adapter instead (no resets)" /> : null}
            </>
          ) : null}
          {boardShared ? <Body small mute>{boardShared.name} shares the Wi-Fi capture card: its resets will drop board links for a few seconds now and then.</Body> : null}
          {boardChanged || (r.boardAdapter && r.boardAdapterInUse && r.boardAdapter !== r.boardAdapterInUse)
            ? <Body small>The board adapter changes when Rune restarts. Boards pair per adapter, so pair them again on the new one.</Body> : null}
          {err ? <Body bad small>{err}</Body> : null}
        </>
      )}
    </View>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 12, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 0.6, flexShrink: 1 },
});
