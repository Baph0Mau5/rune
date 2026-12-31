// Sigil-Hvnt3r: the Stingray pop-up over every page, and SIGINT > Stingray (the devices and their alerts).
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, Heading, HudButton, Leader, Panel, Screen } from '../hudkit';
import { MONO, MONO_BOLD, MONO_MED, useTheme } from '../ui';
import { useLink } from '../boards/views';
import { isHvnt3rBoard } from '../boards/scope';
import { useCells } from '../cells/views';
import { IS_DESKTOP, notify, openStingrayFolder } from '../platform';
import { Severity, Stingray, StingrayState, clearStingrays, dismissAllStingrays, dismissStingray, dismissStingrayPrompt, getStingrays, submitStingray, subscribeStingrays } from './store';

export function useStingrays(): StingrayState {
  const [s, setS] = useState(getStingrays());
  useEffect(() => subscribeStingrays(setS), []);
  return s;
}

const TONE: Record<Severity, string> = { High: '#ff2d3c', Medium: '#ffb020', Low: '#ffd84a' };
const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t).toLocaleDateString(); };
const where = (a: Stingray) => (a.lat != null && a.lon != null ? `${a.lat.toFixed(5)}, ${a.lon.toFixed(5)}${a.posFrom ? ` (${a.posFrom})` : ''}` : 'no position');

// The one-tap EFF hand-off for an alert's capture. desktop/hvnt3r.js saves the Rayhunter ZIP the
// moment the alert fires; this prepares the note and opens Signal to the EFF with it ready to send.
function SubmitRow({ a, force }: { a: Stingray; force?: boolean }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const cap = a.capture;
  const go = async () => {
    setBusy(true);
    const r = await submitStingray(a.key);
    setBusy(false);
    if (!r.ok) notify('Could not prep the capture', r.error || 'Try again, or export it from the device web UI.');
  };
  if (!cap) return <Text style={[x.small, { color: t.mute }]}>Saving the capture from the device…</Text>;
  if (!cap.ready) return (
    <Text style={[x.small, { color: TONE.Medium }]}>Capture not saved ({cap.error}). Open 192.168.1.1:8080, download the recording, and send it to the EFF yourself.</Text>
  );
  // Captured mid-drive: hold the send prompt until the drive ends (force shows it anyway, e.g. SIGINT).
  if (cap.deferred && !force) return (
    <Text style={[x.small, { color: t.mute }]}>Capture saved — Rune will ask you to submit it to the EFF when the drive ends.</Text>
  );
  return (
    <View style={{ gap: 4 }}>
      <Text style={[x.small, { color: cap.submitted ? t.acc : t.fg }]}>
        {cap.submitted
          ? 'Handed to Signal — attach capture.zip and send. (The ZIP has your location: send it only to the EFF.)'
          : 'Capture ready. “Submit” opens Signal to the EFF with the details filled in and the note copied; attach capture.zip and tap send. The ZIP has your location — send it only to the EFF.'}
      </Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <HudButton label={busy ? 'Opening…' : cap.submitted ? 'Submit again' : 'Submit to EFF via Signal'} disabled={busy} onPress={go} />
        {IS_DESKTOP ? <HudButton label="Show capture" onPress={() => { openStingrayFolder(); }} /> : null}
      </View>
    </View>
  );
}

function Toast({ a }: { a: Stingray }) {
  const t = useTheme();
  const tone = TONE[a.severity];
  return (
    <View style={[x.toast, { borderColor: tone }]} accessibilityRole="alert">
      <View style={[x.head, { backgroundColor: tone }]}>
        <Text style={x.headText}>STINGRAY? · {a.severity.toUpperCase()}</Text>
        <Pressable onPress={() => dismissStingray(a.key)} accessibilityRole="button" accessibilityLabel="Dismiss"><Text style={x.headText}>✕</Text></Pressable>
      </View>
      <View style={{ padding: 12, gap: 6 }}>
        <Text style={[x.msg, { color: t.fg }]}>{a.msg}</Text>
        {a.cell ? <Text style={[x.small, { color: t.fg }]}>{a.cell}</Text> : null}
        <Text style={[x.small, { color: t.mute }]}>{where(a)}</Text>
        <Text style={[x.small, { color: t.mute }]}>{a.deviceName} · {ago(a.at)}</Text>
        <Text style={[x.small, { color: t.mute }]}>A flag, not proof: Rayhunter's analyzers saw something a fake base station would do. Note where you are; its recording on the device has the details.</Text>
        <SubmitRow a={a} />
        <View style={{ flexDirection: 'row', gap: 8 }}><HudButton label="Dismiss" onPress={() => dismissStingray(a.key)} /></View>
      </View>
    </View>
  );
}

/** Over every page: the newest two Stingray alerts not dismissed. */
export function StingrayToasts() {
  const s = useStingrays();
  const shown = s.alerts.filter((a) => !a.dismissed).slice(0, 2);
  if (!shown.length) return null;
  return <View style={x.stack} pointerEvents="box-none">{shown.map((a) => <Toast key={a.key} a={a} />)}</View>;
}

/** Over every page once a drive ends: the captures that drive flagged, ready to send to the EFF. */
export function StingraySubmitPrompt() {
  const t = useTheme();
  const s = useStingrays();
  const items = s.alerts.filter((a) => a.capture?.prompt && !a.capture.submitted);
  if (!items.length) return null;
  return (
    <View style={x.promptWrap} pointerEvents="box-none">
      <View style={[x.toast, { borderColor: t.acc }]} accessibilityRole="alert">
        <View style={[x.head, { backgroundColor: t.acc }]}>
          <Text style={x.headText}>DRIVE ENDED · {items.length} STINGRAY CAPTURE{items.length > 1 ? 'S' : ''}</Text>
          <Pressable onPress={dismissStingrayPrompt} accessibilityRole="button" accessibilityLabel="Not now"><Text style={x.headText}>✕</Text></Pressable>
        </View>
        <View style={{ padding: 12, gap: 10 }}>
          <Text style={[x.small, { color: t.fg }]}>This drive flagged a possible fake base station. Submit the capture to the EFF? It opens Signal with the details filled in; attach capture.zip and send. Captures hold your location — send only to the EFF.</Text>
          {items.map((a) => (
            <View key={a.key} style={{ gap: 4 }}>
              <Text style={[x.tag, { color: TONE[a.severity] }]}>{a.severity.toUpperCase()} · {new Date(a.at).toLocaleString()}</Text>
              <Text style={[x.small, { color: t.fg }]}>{a.msg}</Text>
              <SubmitRow a={a} force />
            </View>
          ))}
          <View style={{ flexDirection: 'row' }}><HudButton label="Not now" onPress={dismissStingrayPrompt} /></View>
        </View>
      </View>
    </View>
  );
}

/** SIGINT > Stingray. */
export function StingrayView() {
  const t = useTheme();
  const s = useStingrays();
  const link = useLink();
  const cells = useCells();
  const devices = Object.values(link.boards).filter(isHvnt3rBoard);
  const open = s.alerts.filter((a) => !a.dismissed).length;
  return (
    <Screen>
      <Panel style={{ gap: 8 }}>
        <Heading>{`SIGIL-HVNT3R · ${devices.filter((b) => b.status === 'connected').length} CONNECTED`}</Heading>
        <Body small>An Orbic RC400L running Sigil-Hvnt3r logs the LTE cells its modem hears and watches for fake base stations. Plug it in by USB-C (or join its Wi-Fi) and Rune finds it by itself: its cells join the drive's cell log and map, Rune sends it your GPS position, and its Stingray alerts pop up here.</Body>
        {devices.length === 0 ? <Body mute>No Sigil-Hvnt3r found. It answers at 192.168.1.1:8080 once its USB tethering or Wi-Fi is up.</Body> : devices.map((b) => {
          const last = cells.recent.find((c) => c.from === b.name);
          return (
            <View key={b.address} style={[x.row, { borderColor: b.status === 'connected' ? t.acc : t.line }]}>
              <Text style={[x.lineText, { color: t.fg }]}>{b.name}</Text>
              <Leader label="Link" value={b.status === 'connected' ? `connected${b.connectedAt ? ` ${ago(b.connectedAt)}` : ''}` : b.status} />
              <Leader label="Firmware" value={b.info?.fw ?? '?'} />
              {last ? <Leader label="Last cell" value={`B${last.band} EARFCN ${last.earfcn} PCI ${last.pci} · ${last.sig.toFixed(0)} dBm · ${ago(last.at)}`} /> : <Leader label="Last cell" value="none yet" />}
            </View>
          );
        })}
      </Panel>
      <Panel style={{ gap: 8 }}>
        <Heading>{`STINGRAY ALERTS · ${s.alerts.length}${open ? ` · ${open} NEW` : ''}`}</Heading>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HudButton label="Dismiss all" disabled={!open} onPress={dismissAllStingrays} />
          <HudButton danger label="Clear list" disabled={!s.alerts.length} onPress={clearStingrays} />
        </View>
        {s.alerts.length === 0 ? <Body mute>No alerts. The device's analyzers are watching.</Body> : s.alerts.map((a) => (
          <View key={a.key} style={[x.row, { borderColor: a.dismissed ? t.line : TONE[a.severity] }]}>
            <Text style={[x.tag, { color: TONE[a.severity] }]}>{a.severity.toUpperCase()} · {new Date(a.at).toLocaleString()}</Text>
            <Text style={[x.lineText, { color: t.fg }]}>{a.msg}</Text>
            {a.cell ? <Text style={[x.small, { color: t.fg }]}>{a.cell}</Text> : null}
            <Text style={[x.small, { color: t.mute }]}>{where(a)} · {a.deviceName}</Text>
            {a.capture || !a.dismissed ? <SubmitRow a={a} force /> : null}
            {!a.dismissed ? <View style={{ flexDirection: 'row' }}><HudButton label="Dismiss" onPress={() => dismissStingray(a.key)} /></View> : null}
          </View>
        ))}
        <Body mute small>Each alert saves the device's current recording as a capture ZIP (the QMDL + PCAP + metadata the EFF asks for). “Submit to EFF via Signal” opens Signal to the EFF with the date, place, device and version filled in — attach the ZIP and send. Captures hold your location, so send them only to the EFF, never post them publicly. Alerts are kept on this computer (the last 200). Alerts the device raised while Rune was not connected arrive when it connects, already dismissed.</Body>
      </Panel>
    </Screen>
  );
}

const x = StyleSheet.create({
  stack: { position: 'absolute', top: 86, left: 18, width: 360, gap: 10, zIndex: 1001 },
  promptWrap: { position: 'absolute', bottom: 24, right: 18, width: 380, zIndex: 1002 },
  toast: { borderWidth: 2, backgroundColor: 'rgba(8,8,11,0.97)', shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 12 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 5 },
  headText: { fontFamily: MONO_BOLD, fontSize: 12, letterSpacing: 1, color: '#000' },
  msg: { fontFamily: MONO_MED, fontSize: 15, lineHeight: 20 },
  small: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
  row: { borderWidth: 1, padding: 8, gap: 4, backgroundColor: 'rgba(0,0,0,0.3)' },
  tag: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  lineText: { fontFamily: MONO_MED, fontSize: 14 },
});
