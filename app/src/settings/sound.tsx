// Settings > Sound: Rune's own cues (on/off each, one volume, a Test for each) and this
// computer's audio output (desktop/sound.js): which speaker, its volume, mute.
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Bar, Body, Check, Heading, HudButton, Leader, Panel, Screen, Tag } from '../hudkit';
import { Cue, CueSetting, playCue, setSound, useSound } from '../sound';

const CUES: { id: CueSetting; label: string; what: string; test: Cue }[] = [
  { id: 'alert', label: 'Alert list', what: 'A device on SIGINT > Alert list is heard again.', test: 'alert' },
  { id: 'message', label: 'Mesh messages', what: 'A Meshtastic or MeshCore message arrives on SIGINT > Mesh.', test: 'message' },
  { id: 'drive', label: 'Drive start and end', what: 'A wardrive starts (rising) or ends (falling).', test: 'drive' },
  { id: 'upload', label: 'Uploads sent', what: 'An upload run sent logs (by hand or automatic).', test: 'upload' },
];

type Output = { name: string; label: string; mute: boolean; volume: number; default: boolean };
const bridge = () => (typeof window !== 'undefined' ? (window as any).runeSound : undefined);

export function SoundView() {
  const s = useSound();
  const [outs, setOuts] = useState<Output[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async (p?: Promise<any>) => {
    const b = bridge(); if (!b) return;
    try { const r = await (p ?? b.outputs()); setOuts(r.outputs); setErr(r.error ?? null); } catch (e: any) { setErr(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  }, []);
  useEffect(() => { load(); const t = setInterval(() => load(), 5000); return () => clearInterval(t); }, [load]);
  const cur = outs?.find((o) => o.default) ?? outs?.[0];
  const vol = (d: number) => cur && load(bridge().setVolume(cur.name, Math.max(0, Math.min(100, cur.volume + d))));

  return (
    <Screen>
      <Panel style={{ gap: 8 }}>
        <Heading>RUNE SOUNDS</Heading>
        <Check checked={s.on} label="Sound cues on" onChange={(on) => setSound({ on })} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <HudButton label="−" onPress={() => setSound({ vol: Math.max(0, Math.round((s.vol - 0.1) * 10) / 10) })} />
          <View style={{ flex: 1 }}><Bar pct={s.vol * 100} /></View>
          <HudButton label="+" onPress={() => setSound({ vol: Math.min(1, Math.round((s.vol + 0.1) * 10) / 10) })} />
        </View>
        <Leader label="Cue volume" value={`${Math.round(s.vol * 100)}%`} />
        {CUES.map((c) => (
          <View key={c.id} style={{ gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}><Check checked={s.cues[c.id]} disabled={!s.on} label={c.label} onChange={(v) => setSound({ cues: { [c.id]: v } as any })} /></View>
              <HudButton label="Test" onPress={() => playCue(c.test, true)} />
            </View>
            <Body mute small>{c.what}</Body>
          </View>
        ))}
        <Body mute small>The Spectrum radio has its own volume on SIGINT &gt; Spectrum.</Body>
      </Panel>
      <Panel style={{ gap: 8 }}>
        <Heading>THIS COMPUTER</Heading>
        {!bridge() ? <Body mute>Only on the desktop build.</Body> : null}
        {err ? <Body bad small>{err}</Body> : null}
        {outs && !outs.length && !err ? <Body mute>No audio outputs found.</Body> : null}
        {cur ? (
          <>
            <Leader label="Playing on" value={cur.label} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <HudButton label="−" onPress={() => vol(-5)} />
              <View style={{ flex: 1 }}><Bar pct={cur.mute ? 0 : cur.volume} /></View>
              <HudButton label="+" onPress={() => vol(5)} />
            </View>
            <Leader label="Volume" value={cur.mute ? 'muted' : `${cur.volume}%`} />
            <Check checked={cur.mute} label="Mute" onChange={(m) => load(bridge().setMute(cur.name, m))} />
          </>
        ) : null}
        {outs && outs.length > 1 ? (
          <View style={{ gap: 4 }}>
            <Body mute small>Outputs (speaker, headphones, Bluetooth, HDMI):</Body>
            {outs.map((o) => (
              <View key={o.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ flex: 1 }}><Body small>{o.label}</Body></View>
                {o.default ? <Tag kind="lime">IN USE</Tag> : <HudButton label="Use" onPress={() => load(bridge().setDefault(o.name))} />}
              </View>
            ))}
          </View>
        ) : null}
        <Body mute small>This is the system volume: it applies to everything on this computer, not only Rune.</Body>
      </Panel>
    </Screen>
  );
}
