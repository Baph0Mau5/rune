// Settings > API Keys > Add API keys: type the keys on a phone instead of the Deck's or uConsole's
// on-screen keyboard. Rune raises its phone hotspot (desktop/phoneportal.js, mode 'keys': on a
// Rune Link 0.5 dongle, or this computer's Wi-Fi), the phone joins it from the first QR, opens the
// page from the second, pastes its keys and presses Save. Rune keeps them in the keyring and turns
// the hotspot off by itself.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Body, HudButton, Leader } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { HIDDEN, usePrivacy } from '../privacy';
import { Qr, wifiQr } from '../avicide/qr';

type Portal = { on: boolean; mode?: string; via: 'dongle' | 'laptop' | null; ssid: string; pass: string; sta: number; url: string; error: string | null };
type Desktop = {
  portalStart(o: { mode: 'keys' }): Promise<Portal>; portalStop(): Promise<Portal>; portalStatus(): Promise<Portal>;
  onPortalEvent(cb: (m: any) => void): () => void;
};
const desktop = (): Desktop | undefined => {
  const d = typeof window !== 'undefined' ? (window as any).runeDesktop : undefined;
  return d?.portalStart ? d : undefined;
};
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** The button, and while the hotspot is up for keys, its codes. onSaved: reload the key list. */
export function AddKeysFromPhone({ onSaved }: { onSaved: () => void }) {
  const t = useTheme();
  const priv = usePrivacy();
  const [p, setP] = useState<Portal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<string[] | null>(null);
  useEffect(() => {
    const d = desktop();
    if (!d) return;
    d.portalStatus().then(setP, () => {});
    return d.onPortalEvent((m) => {
      if (m.t === 'status') setP({ on: !!m.on, mode: m.mode, via: m.via, ssid: m.ssid, pass: m.pass, sta: m.sta || 0, url: m.url, error: m.error ?? null });
      if (m.t === 'keys') { setSaved(m.saved || []); onSaved(); }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!desktop()) return null;
  const open = !!p?.on && p.mode === 'keys';
  const start = async () => {
    setBusy(true); setError(''); setSaved(null);
    try { setP(await desktop()!.portalStart({ mode: 'keys' })); } catch (e) { setError(clean(e)); } finally { setBusy(false); }
  };
  const stop = async () => { try { setP(await desktop()!.portalStop()); } catch { /* gone */ } };

  if (!open) return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row' }}>
        <HudButton primary label={busy ? 'Starting the hotspot…' : 'Add API keys'} trailing="+" disabled={busy} onPress={start} />
      </View>
      <Body mute small>Type your keys on your phone instead of here: Rune opens a short-lived Wi-Fi hotspot (on the Rune Link dongle, or this computer), you open its page on the phone, paste the keys and press Save. The hotspot closes by itself.</Body>
      <Body mute small>Before you start: the hotspot has no internet, so first copy each key from the service's website into a note or password manager on the phone.</Body>
      {saved ? <Body good small>{saved.length ? `Saved from your phone: ${saved.join(', ')}.` : 'Saved.'}</Body> : null}
      {error ? <Body bad small>{error}</Body> : null}
    </View>
  );
  return (
    <View style={{ gap: 8, borderWidth: 1, borderColor: t.acc, padding: 12, backgroundColor: 'rgba(0,0,0,0.35)' }}>
      <Text style={{ fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8, color: t.mute }}>
        {`ADD API KEYS · ${p!.via === 'dongle' ? 'RUNE LINK HOTSPOT' : 'THIS COMPUTER\'S HOTSPOT'} · ${p!.sta ? `${p!.sta} PHONE${p!.sta === 1 ? '' : 'S'} JOINED` : 'WAITING FOR A PHONE'}`}
      </Text>
      {priv ? <Body small>Privacy mode is on: the codes, network and password are hidden. Press P to show them.</Body> : null}
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        {priv ? null : <View style={{ alignItems: 'center', gap: 4 }}><Qr text={wifiQr(p!.ssid, p!.pass)} size={150} /><Text style={{ fontFamily: MONO, fontSize: 11, color: t.mute }}>1. scan to join</Text></View>}
        {priv ? null : <View style={{ alignItems: 'center', gap: 4 }}><Qr text={p!.url} size={150} /><Text style={{ fontFamily: MONO, fontSize: 11, color: t.mute }}>2. scan to open the page</Text></View>}
        <View style={{ flex: 1, minWidth: 180, gap: 3 }}>
          <Leader label="Network" value={priv ? HIDDEN : p!.ssid} />
          <Leader label="Password" value={priv ? HIDDEN : p!.pass} />
          <Leader label="Page" value={priv ? HIDDEN : p!.url} />
          <Body small>1. Have your keys copied on the phone first: this hotspot has no internet.</Body>
          <Body small>2. Scan the first code to join the Wi-Fi.</Body>
          <Body small>3. Scan the second code to open the page. If the phone says "No internet", stay on this network anyway.</Body>
          <Body small>4. Paste your keys and press Save: this closes by itself.</Body>
          {p!.via === 'laptop' ? <Body mute small>This computer is off its usual Wi-Fi until then.</Body> : null}
        </View>
      </View>
      {p!.error ? <Body bad small>{p!.error}</Body> : null}
      <View style={{ flexDirection: 'row' }}><HudButton label="Cancel" onPress={stop} /></View>
    </View>
  );
}
