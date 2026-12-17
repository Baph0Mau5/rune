// Alerts: the pop-up when a device on the alert list is picked up, and SIGINT > Alert list.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Body, Check, Heading, HudButton, Panel, Rule, Screen } from '../hudkit';
import { MONO, MONO_BOLD, MONO_MED, useTheme } from '../ui';
import { CapKind, KIND_COLOR, KIND_LABEL } from '../map/captures';
import { distM, useUnits } from '../units';
import { getTheme } from '../theme/store';
import { ritesOf } from '../theme/palette';
import { RuneText, Ward } from '../rites/kit';
import { AlertsState, addWatch, compass, dismissAlert, getAlerts, LiveAlert, removeWatch, subscribeAlerts, updateWatch } from './store';

export function useAlerts(): AlertsState {
  const [s, setS] = useState(getAlerts());
  useEffect(() => subscribeAlerts(setS), []);
  return s;
}

const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`; };
const ALERT = '#ff246e';

function Arrow({ deg, size = 46, color }: { deg: number; size?: number; color: string }) {
  return (
    <View style={{ width: size, height: size, transform: [{ rotate: `${Math.round(deg)}deg` }] }}>
      <Svg width={size} height={size} viewBox="0 0 24 24"><Path d="M12 2 L19 20 L12 16 L5 20 Z" fill={color} stroke="#000" strokeWidth={1} /></Svg>
    </View>
  );
}

/** Where it is, in words: "about 120 m NE, ahead left". */
export function whereText(a: LiveAlert) {
  if (a.est && Number.isFinite(a.est.distM)) return `about ${distM(Math.max(10, Math.round(a.est.distM / 10) * 10))} ${compass(a.est.bearing)}${a.est.relative ? `, ${a.est.relative}` : ''}`;
  if (a.guessM != null) return `about ${distM(Math.round(a.guessM / 5) * 5)} away by signal; no direction yet, keep moving`;
  return 'no position yet';
}

function Toast({ a, onMap }: { a: LiveAlert; onMap: () => void }) {
  const t = useTheme();
  const fresh = Date.now() - a.lastAt < 15000;
  // The arrow points to it: relative to the way you are driving when that is known (up = ahead), else up = north.
  const rel = a.est && Number.isFinite(a.est.bearing) ? a.est.bearing - (a.est.heading ?? 0) : null;
  const wards = ritesOf(getTheme()).wards; // the UMBRAVOX rite: the card materialises and its name surfaces out of runes
  const card = (
    <View style={[x.toast, { borderColor: fresh ? ALERT : t.line }]} accessibilityRole="alert">
      <View style={x.head}>
        <Text style={[x.headText, { color: '#000' }]}>ALERT · {KIND_LABEL[a.kind].toUpperCase()}</Text>
        <Pressable onPress={() => dismissAlert(a.key)} accessibilityRole="button" accessibilityLabel="Dismiss"><Text style={[x.headText, { color: '#000' }]}>✕</Text></Pressable>
      </View>
      <View style={{ padding: 12, gap: 6 }}>
        {wards ? <RuneText run={a.key} text={a.name} style={[x.name, { color: t.fg }]} runeColor={ALERT} numberOfLines={2} /> : <Text style={[x.name, { color: t.fg }]} numberOfLines={2}>{a.name}</Text>}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {rel != null ? <Arrow deg={rel} color={ALERT} /> : <View style={[x.noArrow, { borderColor: t.mute }]}><Text style={[x.small, { color: t.mute }]}>?</Text></View>}
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[x.big, { color: fresh ? ALERT : t.mute }]}>{a.rssi > -150 ? `${a.rssi} dBm` : '—'}</Text>
            <Text style={[x.small, { color: t.fg }]}>{whereText(a)}</Text>
          </View>
        </View>
        <Text style={[x.small, { color: t.mute }]}>{a.id} · heard {ago(a.lastAt)}{a.heardBy.length ? ` by ${a.heardBy.join(', ')}` : ''}</Text>
        {a.est ? <Text style={[x.small, { color: t.mute }]}>Rough guess from {a.heardBy.length > 1 ? 'several devices and ' : ''}signal strength along the last {distM(a.est.spreadM)} driven.</Text> : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HudButton primary label="Show on map" onPress={onMap} />
          <HudButton label="Dismiss" onPress={() => dismissAlert(a.key)} />
        </View>
      </View>
    </View>
  );
  return wards ? <Ward run={a.key} tone={ALERT}>{card}</Ward> : card;
}
/** Pop-ups over every page: the newest three alerts not dismissed. */
export function AlertToasts({ onMap }: { onMap: () => void }) {
  const s = useAlerts();
  useUnits();
  const shown = s.live.filter((a) => !a.dismissed).slice(0, 3);
  if (!shown.length) return null;
  return <View style={x.stack} pointerEvents="box-none">{shown.map((a) => <Toast key={a.key} a={a} onMap={onMap} />)}</View>;
}

const KINDS: CapKind[] = ['wifi', 'ble', 'subghz', 'lora'];

/** SIGINT > Alert list. */
export function AlertListView() {
  const t = useTheme();
  const s = useAlerts();
  useUnits();
  const [kind, setKind] = useState<CapKind>('wifi');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const add = () => { if (!id.trim()) return; addWatch(kind, id.trim(), name.trim() || id.trim()); setId(''); setName(''); };
  return (
    <Screen>
      <Panel style={{ gap: 10 }}>
        <Heading>{`ALERT LIST · ${s.list.length}`}</Heading>
        <Body small>When a drive picks up a device on this list, Rune pops up its name, signal and a rough direction. Add devices from SIGINT (Map or Suspicious, pick one) or from the Map tab (click a dot), or type one here.</Body>
        {s.list.length === 0 ? <Body mute>Nothing on the list yet.</Body> : s.list.map((w) => (
          <View key={w.key} style={[x.row, { borderColor: w.on ? KIND_COLOR[w.kind] : t.line }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[x.tag, { color: KIND_COLOR[w.kind] }]}>{KIND_LABEL[w.kind].toUpperCase()}</Text>
              <TextInput value={w.name} onChangeText={(v) => updateWatch(w.key, { name: v })} style={[x.input, { color: t.fg, borderColor: t.line, flex: 1 }]} />
            </View>
            <Text style={[x.small, { color: t.mute }]}>{w.id}{w.id.endsWith('*') ? ' (prefix)' : ''} · added {new Date(w.addedAt).toLocaleDateString()}{w.lastAlert ? ` · last alert ${ago(w.lastAlert)} · ${w.alerts} alert${w.alerts === 1 ? '' : 's'}` : ' · no alerts yet'}</Text>
            <TextInput value={w.note} placeholder="Note (why it is on the list)" placeholderTextColor={t.mute} onChangeText={(v) => updateWatch(w.key, { note: v })} style={[x.input, { color: t.fg, borderColor: t.line }]} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}><Check checked={w.on} onChange={(v) => updateWatch(w.key, { on: v })} label="Alert when seen" /></View>
              <HudButton danger label="Remove" onPress={() => removeWatch(w.key)} />
            </View>
          </View>
        ))}
        <Rule />
        <Text style={[x.label, { color: t.mute }]}>ADD BY HAND</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {KINDS.map((k) => <HudButton key={k} label={KIND_LABEL[k]} primary={kind === k} onPress={() => setKind(k)} />)}
        </View>
        <TextInput value={id} onChangeText={setId} placeholder={kind === 'wifi' || kind === 'ble' ? 'MAC, or a prefix ending in * (AA:BB:CC*)' : 'ID as the Map tab shows it'} placeholderTextColor={t.mute}
          autoCapitalize="characters" style={[x.input, { color: t.fg, borderColor: t.line }]} />
        <TextInput value={name} onChangeText={setName} placeholder="Name to show" placeholderTextColor={t.mute} style={[x.input, { color: t.fg, borderColor: t.line }]} />
        <View style={{ flexDirection: 'row' }}><HudButton primary label="Add" disabled={!id.trim()} onPress={add} /></View>
      </Panel>
      <Panel style={{ gap: 8 }}>
        <Heading>{`HEARD NOW · ${s.live.length}`}</Heading>
        {s.live.length === 0 ? <Body mute>No device on the list has been heard in the last five minutes.</Body> : s.live.map((a) => (
          <View key={a.key} style={[x.row, { borderColor: Date.now() - a.lastAt < 15000 ? ALERT : t.line }]}>
            <Text style={[x.lineText, { color: t.fg }]}>{a.name}</Text>
            <Text style={[x.small, { color: t.mute }]}>{a.rssi > -150 ? `${a.rssi} dBm · ` : ''}{whereText(a)}</Text>
            <Text style={[x.small, { color: t.mute }]}>heard {ago(a.lastAt)}{a.heardBy.length ? ` by ${a.heardBy.join(', ')}` : ''}</Text>
          </View>
        ))}
        <Body mute small>Directions are rough: worked out from signal strength where each board heard the device, so they get better the more you move past it. Rune does this once a second for the devices on the list only.</Body>
      </Panel>
    </Screen>
  );
}

const x = StyleSheet.create({
  stack: { position: 'absolute', top: 86, right: 18, width: 350, gap: 10, zIndex: 1000 },
  toast: { borderWidth: 2, backgroundColor: 'rgba(8,8,11,0.97)', shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 12 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 5, backgroundColor: ALERT },
  headText: { fontFamily: MONO_BOLD, fontSize: 12, letterSpacing: 1 },
  name: { fontFamily: MONO_MED, fontSize: 18 },
  big: { fontFamily: MONO_MED, fontSize: 22, fontVariant: ['tabular-nums'] },
  small: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
  noArrow: { width: 46, height: 46, borderWidth: 1, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  row: { borderWidth: 1, padding: 8, gap: 5, backgroundColor: 'rgba(0,0,0,0.3)' },
  tag: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  input: { fontFamily: MONO, fontSize: 13, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: 'rgba(0,0,0,0.4)' },
  label: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  lineText: { fontFamily: MONO_MED, fontSize: 14 },
});
