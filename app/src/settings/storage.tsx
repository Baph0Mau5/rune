// Settings > Log storage: where Rune keeps its logs (desktop/storage.js). Everything goes in a
// "Rune" folder inside the folder chosen here; the change takes effect when Rune restarts.
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Bar, Body, Heading, HudButton, Leader, Panel, Rule, Screen, Tag } from '../hudkit';

type Folder = { name: string; bytes: number; files: number };
type St = { active: string; isDefault: boolean; defaultDir: string; pending: string | null; warn: string | null; space: { free: number; total: number } | null; folders: Folder[]; removable: { name: string; path: string }[] };
const bridge = () => (typeof window !== 'undefined' ? (window as any).runeStorage : undefined);
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`);
// What each folder holds, for the list.
const WHAT: Record<string, string> = {
  drives: 'Wi-Fi / Bluetooth drive logs (WiGLE CSV)', tracks: 'GPS tracks', runs: 'Run reports', 'master-log': 'Master log copies',
  lora: 'LoRa sightings', mesh: 'Mesh messages', adsb: 'Aircraft (ADS-B)', subghz: 'Sub-GHz finds', devices: 'Device notes',
  backups: 'Board backups', firmware: 'Firmware backups', streets: 'Street data', routes: 'Planned routes', avicide: 'Avicide photos',
};

export function StorageView() {
  const [s, setS] = useState<St | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const act = useCallback(async (what: string, p: () => Promise<St | boolean>) => {
    setBusy(what); setErr(null);
    try { const r = await p(); if (r && typeof r === 'object') setS(r); return true; } catch (e) { setErr(clean(e)); return false; } finally { setBusy(null); }
  }, []);
  useEffect(() => { const b = bridge(); if (b) b.state().then(setS).catch((e: any) => setErr(clean(e))); }, []);
  const b = bridge();
  if (!b) return <Screen><Panel><Heading>LOG STORAGE</Heading><Body mute>Only on the desktop build.</Body></Panel></Screen>;
  if (!s) return <Screen><Panel><Heading>LOG STORAGE</Heading><Body mute>{err ?? 'Looking…'}</Body></Panel></Screen>;
  const total = s.folders.reduce((a, f) => a + f.bytes, 0);
  const usedPct = s.space ? 100 - (s.space.free / s.space.total) * 100 : 0;

  return (
    <Screen>
      <Panel style={{ gap: 8 }}>
        <Heading>WHERE LOGS GO</Heading>
        <Leader label="Now" value={s.active} />
        {s.warn ? <Body bad small>{s.warn}</Body> : null}
        {s.pending ? (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Tag kind="pink">AFTER RESTART</Tag><Body small>{s.pending}</Body></View>
            <Body mute small>Logs already written stay in {s.active} unless you copy them. Copying never overwrites a file already there.</Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <HudButton label={busy === 'copy' ? 'Copying…' : copied ? 'Copied' : 'Copy my logs there'} disabled={!!busy} onPress={async () => { if (await act('copy', () => b.copy())) setCopied(true); }} />
              <HudButton label="Restart Rune now" primary disabled={!!busy} onPress={() => act('restart', () => b.restart())} />
            </View>
          </View>
        ) : null}
        <Rule />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <HudButton label="Choose a folder…" disabled={!!busy} onPress={() => { setCopied(false); act('choose', () => b.choose()); }} />
          {!s.isDefault || s.pending ? <HudButton label="Back to Documents" disabled={!!busy} onPress={() => { setCopied(false); act('reset', () => b.reset()); }} /> : null}
          <HudButton label="Open folder" disabled={!!busy} onPress={() => act('open', () => b.open('active'))} />
        </View>
        {s.removable.length ? (
          <View style={{ gap: 4 }}>
            <Body mute small>Drives plugged in (USB, SD card):</Body>
            {s.removable.map((r) => (
              <View key={r.path} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ flex: 1 }}><Body small>{r.name}</Body></View>
                <HudButton label="Use this drive" disabled={!!busy} onPress={() => { setCopied(false); act('use', () => b.use(r.path)); }} />
              </View>
            ))}
          </View>
        ) : null}
        <Body mute small>Rune makes a "Rune" folder in the folder you choose. If that drive is missing when Rune starts, it uses {s.defaultDir} until it is back.</Body>
        {err ? <Body bad small>{err}</Body> : null}
      </Panel>
      <Panel style={{ gap: 4 }}>
        <Heading>{`WHAT'S IN IT · ${size(total)}`}</Heading>
        {s.space ? (
          <>
            <Bar pct={usedPct} />
            <Leader label="Free on this drive" value={`${size(s.space.free)} of ${size(s.space.total)}`} />
            <Rule />
          </>
        ) : null}
        {s.folders.length ? s.folders.map((f) => <Leader key={f.name} label={WHAT[f.name] ?? f.name} value={`${size(f.bytes)} · ${f.files} file${f.files === 1 ? '' : 's'}`} />) : <Body mute small>Nothing saved yet.</Body>}
      </Panel>
    </Screen>
  );
}
