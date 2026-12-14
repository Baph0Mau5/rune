// Settings > Uploads: send finished logs by themselves (desktop/uploads.js). Off until turned on.
// Sending by hand, and what each service already has: SIGINT > Uploads.
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, Check, Heading, Leader, Panel, Rule, Screen, Tag } from '../hudkit';

type Auto = { auto: boolean; adsb: boolean; list: { id: string; name: string; ready: boolean; on: boolean }[]; last: { at: number; ok: boolean; text: string } | null; backoffUntil: number };
const bridge = () => (typeof window !== 'undefined' ? (window as any).runeUploads : undefined);
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function UploadSettingsView() {
  const [a, setA] = useState<Auto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { bridge()?.autoGet().then(setA).catch((e: any) => setErr(clean(e))); }, []);
  useEffect(() => {
    load();
    const off = bridge()?.onEvent((m: any) => { if (m.t === 'auto' || m.t === 'done') load(); });
    return () => off?.();
  }, [load]);
  const set = async (patch: Record<string, unknown>) => { try { setA(await bridge().autoSet(patch)); setErr(null); } catch (e) { setErr(clean(e)); } };
  if (!bridge()) return <Screen><Panel><Heading>UPLOADS</Heading><Body mute>Only on the desktop build.</Body></Panel></Screen>;
  if (!a) return <Screen><Panel><Heading>UPLOADS</Heading><Body mute>{err ?? 'Loading…'}</Body></Panel></Screen>;
  const ready = a.list.filter((s) => s.ready);

  return (
    <Screen>
      <Panel style={{ gap: 8 }}>
        <Heading>AUTOMATIC UPLOADS</Heading>
        <Check checked={a.auto} label="Upload finished logs by themselves" onChange={(v) => set({ auto: v })} />
        <Body mute small>A log counts as finished once nothing has written to it for 3 minutes, so a drive is sent after it ends. Rune checks every minute; after a failure (no connection, a bad key) it waits half an hour before trying again.</Body>
        <Rule />
        <Body small>Send to:</Body>
        {a.list.map((s) => (
          <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}><Check checked={s.on} disabled={!s.ready} label={s.name} onChange={(v) => set({ services: { [s.id]: v } })} /></View>
            {!s.ready ? <Tag>NO KEY</Tag> : null}
          </View>
        ))}
        {!ready.length ? <Body bad small>No service has a key yet: add them in Settings &gt; API Keys.</Body> : null}
        <Check checked={a.adsb} label="Aircraft sightings (ADS-B) too" onChange={(v) => set({ adsb: v })} />
        {err ? <Body bad small>{err}</Body> : null}
      </Panel>
      <Panel style={{ gap: 6 }}>
        <Heading>LAST AUTOMATIC RUN</Heading>
        {a.last ? (
          <>
            <Leader label="When" value={new Date(a.last.at).toLocaleString()} />
            <Body small bad={!a.last.ok}>{a.last.text}</Body>
          </>
        ) : <Body mute small>{a.auto ? 'Nothing sent automatically yet.' : 'Automatic uploads are off.'}</Body>}
        {a.backoffUntil > Date.now() ? <Body mute small>Trying again after {new Date(a.backoffUntil).toLocaleTimeString()}.</Body> : null}
        <Rule />
        <Body mute small>To send now, or see what each service already has: SIGINT &gt; Uploads.</Body>
      </Panel>
    </Screen>
  );
}
