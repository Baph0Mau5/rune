// SIGINT > Sources > Merge (user, 2026-12-24): board SD logs into the master log, without the command
// line. Rune runs sigil-sense's sdmerge.py into a staging folder (desktop/merge.js), shows what it
// would change, and only Swap in replaces the master log (the old one is kept as a dated backup).
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, Check, Heading, HudButton, Leader, Panel } from '../hudkit';
import { loadOsint } from './store';

type Source = { dir: string; kind: 'board' | 'card'; label: string; files: number; fresh: number };
type Result = { staging: string; ok: boolean; code: number; before: { master: number; held: number }; after: { master: number; held: number } | null; log: string };
const api = () => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);
const n = (x: number) => x.toLocaleString();
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function MergePanel() {
  const [list, setList] = useState<{ master: string | null; sources: Source[]; own: number } | null>(null);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const b = api();

  const refresh = async () => {
    if (!b?.mergeSources) return;
    try {
      const l = await b.mergeSources();
      setList(l);
      // New files are picked by default; folders already merged as they are now are not.
      setPick((p) => Object.fromEntries(l.sources.map((s: Source) => [s.dir, p[s.dir] ?? s.fresh > 0])));
    } catch (e) { setMsg({ text: clean(e), bad: true }); }
  };
  useEffect(() => { refresh(); }, []);

  if (!b?.mergeSources) return null;
  const chosen = (list?.sources ?? []).filter((s) => pick[s.dir]).map((s) => s.dir);

  const run = async () => {
    setBusy('Merging… (sdmerge reads every row, this takes a little while)'); setMsg(null); setRes(null);
    try { setRes(await b.mergeRun(chosen)); } catch (e) { setMsg({ text: clean(e), bad: true }); }
    setBusy(null);
  };
  const swap = async () => {
    if (!res) return;
    setBusy('Swapping in…');
    try {
      const r = await b.mergeApply(res.staging);
      setMsg({ text: `Done. The master log is updated; the old one is kept at ${r.backup}.` });
      setRes(null);
      loadOsint();
      await refresh();
    } catch (e) { setMsg({ text: clean(e), bad: true }); }
    setBusy(null);
  };
  const discard = async () => { if (res) await b.mergeDiscard(res.staging).catch(() => {}); setRes(null); setMsg({ text: 'Discarded: the master log was not changed.' }); };

  return (
    <Panel style={{ gap: 8 }}>
      <Heading>MERGE INTO THE MASTER LOG</Heading>
      <Body small>Adds board SD logs to the master log: the ones Rune copied off your boards (Missed rows on Uploads) and any SD card plugged into this computer. Repeats are filtered the way the boards do it, and rows a service still lacks stay waiting for upload. You see the result before anything changes.</Body>
      {!list ? <Body small mute>Looking for logs…</Body>
        : !list.master ? <Body small bad>No master log found, so there is nothing to merge into.</Body>
        : !list.sources.length ? <Body small mute>No board logs to merge yet. Copy them with Missed rows on Uploads, or plug in a board's SD card.</Body>
        : list.sources.map((s) => (
            <Check key={s.dir} checked={!!pick[s.dir]} onChange={(on) => setPick({ ...pick, [s.dir]: on })}
              label={`${s.label}: ${s.files} file${s.files === 1 ? '' : 's'}${s.kind === 'board' ? (s.fresh ? `, ${s.fresh} not merged yet` : ', all merged already') : ''}`} />
          ))}
      {list?.master && list.sources.length && !res ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HudButton primary label={busy ?? 'Merge'} disabled={!!busy || !chosen.length} onPress={run} />
          <HudButton label="Refresh" disabled={!!busy} onPress={refresh} />
        </View>
      ) : null}
      {res ? (
        <View style={{ gap: 4 }}>
          {res.ok && res.after ? <>
            <Leader label="Uploaded rows" value={`${n(res.before.master)} → ${n(res.after.master)}`} />
            <Leader label="Waiting to upload" value={`${n(res.before.held)} → ${n(res.after.held)}`} />
            <Body small mute>{res.log.split('\n').filter((l) => /^(master\.csv|held for upload|sigil_\d+)/.test(l)).slice(-8).join('\n')}</Body>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <HudButton primary label={busy ?? 'Swap in'} disabled={!!busy} onPress={swap} />
              <HudButton label="Discard" disabled={!!busy} onPress={discard} />
            </View>
          </> : <>
            <Body small bad>{`The merge did not pass its checks (exit ${res.code}). The master log was not changed.`}</Body>
            <Body small mute>{res.log.split('\n').slice(-12).join('\n')}</Body>
            <View style={{ flexDirection: 'row' }}><HudButton label="Discard" onPress={discard} /></View>
          </>}
        </View>
      ) : null}
      {busy && res ? <Body small mute>{busy}</Body> : null}
      {msg ? <Body small bad={msg.bad} good={!msg.bad}>{msg.text}</Body> : null}
      {list && list.own ? <Body small mute>{`Your ${list.own} saved boards' own addresses are left out of the log.`}</Body> : null}
    </Panel>
  );
}
