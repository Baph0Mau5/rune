// Privacy mode (Settings > Privacy, the P key, or the PRIVACY switch in the bottom bar): for
// streaming, screenshots and showing Rune to people. While it is on, every map is covered, GPS
// coordinates read "hidden", MAC addresses (Wi-Fi BSSIDs, Bluetooth devices, boards) keep only their
// maker part, and Wi-Fi network names are hidden. Only the screen changes: logs and uploads are not
// affected. Saved across restarts.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MONO, MONO_MED, useTheme } from './ui';

const KEY = 'rune.privacy';
let on = (() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } })();
const listeners = new Set<(v: boolean) => void>();
export const getPrivacy = () => on;
export function setPrivacy(v: boolean) {
  on = v;
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* private browsing */ }
  listeners.forEach((l) => l(v));
}
export const togglePrivacy = () => setPrivacy(!on);
export function subscribePrivacy(cb: (v: boolean) => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
/** Re-render when privacy mode changes. */
export function usePrivacy(): boolean {
  const [v, setV] = useState(on);
  useEffect(() => subscribePrivacy(setV), []);
  return v;
}

export const HIDDEN = 'hidden';
/** "lat, lon" with the given decimals, or "hidden". */
export const coords = (lat: number, lon: number, digits = 5) => (on ? HIDDEN : `${lat.toFixed(digits)}, ${lon.toFixed(digits)}`);
/** A single coordinate value, or "hidden". */
export const coord = (x: number, digits = 5) => (on ? HIDDEN : x.toFixed(digits));
/** A MAC address with only its maker part (first three bytes) left: "AA:BB:CC:••:••:••". Other text passes. */
export function mac(s: string | null | undefined): string {
  if (!s || !on) return s ?? '';
  const parts = s.split(/([:-])/);
  const bytes = parts.filter((_, i) => i % 2 === 0);
  if (bytes.length < 6 || !bytes.every((b) => /^[0-9a-f]{2}$/i.test(b))) return '••••••'; // not a MAC (a device id): all of it
  return bytes.map((b, i) => (i < 3 ? b : '••')).join(parts[1] || ':');
}
/** The last few characters of a MAC (what Rune shows as a short id), or "••••". */
export const macTail = (s: string) => (on ? '••••' : s);
/** A Wi-Fi network name, or "hidden". */
export const ssid = (s: string | null | undefined) => (on ? HIDDEN : s ?? '');
/** A device's own name (a Wi-Fi network, a phone's Bluetooth name...), or "hidden". */
export const deviceName = (s: string | null | undefined) => (on ? HIDDEN : s ?? '');

/** What a map shows while privacy mode is on. */
export function MapHidden({ height = 460, fill = false }: { height?: number; fill?: boolean }) {
  const t = useTheme();
  return (
    <View style={[s.box, fill ? { flex: 1 } : { height }, { borderColor: t.line }]} accessibilityLabel="Map hidden: privacy mode is on">
      <Text style={[s.title, { color: t.acc }]}>MAP HIDDEN</Text>
      <Text style={[s.body, { color: t.mute }]}>Privacy mode is on. Press P, or switch it off in the bottom bar or Settings &gt; Privacy.</Text>
    </View>
  );
}
const s = StyleSheet.create({
  box: { borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 16, backgroundColor: 'rgba(5,6,10,0.85)', minHeight: 160 },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 2 },
  body: { fontFamily: MONO, fontSize: 12, textAlign: 'center' },
});
