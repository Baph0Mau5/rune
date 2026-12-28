// SIGINT > Uploads: every log a service still lacks (Rune's drives, the master log's waiting board
// logs, ADS-B aircraft), sent from here (desktop/uploads.js, desktop/adsb-upload.js), and your
// accounts on WDGWars (gang) and WarDrift (character, armor, team). Keys: Settings > API Keys.
import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Body, Col, Heading, HudButton, Leader, Panel, Screen, Tag, useDense } from '../hudkit';
import { MONO, MONO_MED, useTheme, accA } from '../ui';
import { HIDDEN, usePrivacy } from '../privacy';
import { MissedLogs } from '../boards/sdviews';

type Per = { status: 'done' | 'waiting' | 'failed' | 'writing' | 'empty' | 'big' | 'na'; text?: string };
type LogFile = { file: string; name: string; source: string; rows: number; size: number; mtime: number; writing: boolean; per: Record<string, Per> };
type Service = { id: string; name: string; ready: boolean; custom: boolean; url?: string };
type Result = { at: number; ok: boolean; text: string };
type AdsbUp = { busy: boolean; last: Record<string, Result & { sent?: number }>; pending: Record<string, number>; sightings: number };
type State = {
  busy: boolean; progress: { service: string; file: string; done: number; total: number } | null; master: string | null; drives: string;
  services: Service[]; files: LogFile[]; pending: Record<string, number>; lastRun: Record<string, Result>; adsb: AdsbUp;
};
type Fields = Record<string, string | number>;
type Account = {
  ok: boolean; text?: string; user?: string; avatar?: string; fields?: Fields;
  gang?: { name: string; role?: string; icon?: string; color?: string; fields?: Fields };
  devices?: { name: string; total: number; uploads: number; last: string }[]; badges?: string[];
  character?: { name?: string; image?: string; fields?: Fields };
  armor?: { slot: string; name: string; image?: string; fields?: Fields }[];
  team?: { name: string; icon?: string; fields?: Fields };
};
type Accounts = { wdgwars?: Account; wardrift?: Account; at?: number };
type Bridge = {
  state(): Promise<State>; run(only?: string): Promise<State>; adsb(): Promise<State>; accounts(force?: boolean): Promise<Accounts>;
  onEvent(cb: (m: any) => void): () => void;
};
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeUploads : undefined);
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const ADSB_NAME: Record<string, string> = { wdgwars: 'WDGWars', wardrift: 'WarDrift' };
const STATUS: Record<Per['status'], { label: string; kind: 'plain' | 'lime' | 'pink' }> = {
  done: { label: 'SENT', kind: 'lime' }, waiting: { label: 'WAITING', kind: 'plain' }, failed: { label: 'FAILED', kind: 'pink' },
  writing: { label: 'RECORDING', kind: 'plain' }, empty: { label: 'EMPTY', kind: 'plain' }, big: { label: 'TOO BIG', kind: 'pink' },
  na: { label: 'NOT TAKEN', kind: 'plain' },
};
const when = (at: number) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const num = (v: string | number) => (typeof v === 'number' ? v.toLocaleString() : v);

function useUploads() {
  const [s, setS] = useState<State | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const b = bridge();
    if (!b) return;
    b.state().then(setS, (e) => setError(clean(e)));
    const off = b.onEvent((m) => { if (m?.t === 'state') setS(m.state); });
    const t = setInterval(() => { b.state().then(setS, () => {}); }, 60000);   // a drive that stopped recording
    return () => { off(); clearInterval(t); };
  }, []);
  const act = async (fn: () => Promise<State>) => { setError(''); try { setS(await fn()); } catch (e) { setError(clean(e)); } };
  return { s, error, act };
}

function useAccounts() {
  const [a, setA] = useState<Accounts | null>(null);
  const [busy, setBusy] = useState(false);
  const load = (force?: boolean) => { const b = bridge(); if (!b) return; setBusy(true); b.accounts(force).then(setA, (e) => setA({ wdgwars: { ok: false, text: clean(e) } })).finally(() => setBusy(false)); };
  useEffect(() => load(), []);
  return { a, busy, reload: () => load(true) };
}

// Dense (uConsole, Deck): the stats as small tiles, two or three a row, instead of one line each.
function FieldList({ fields }: { fields?: Fields }) {
  const t = useTheme();
  const dense = useDense();
  if (!fields) return null;
  if (!dense) return <>{Object.entries(fields).map(([k, val]) => <Leader key={k} label={k} value={String(num(val))} />)}</>;
  return (
    <View style={v.tiles}>
      {Object.entries(fields).map(([k, val]) => (
        <View key={k} style={[v.tile, { borderColor: 'rgba(255,255,255,0.1)' }]}>
          <Text style={[v.tileLabel, { color: t.mute }]} numberOfLines={1}>{k}</Text>
          <Text style={[v.tileValue, { color: t.fg }]} numberOfLines={1}>{String(num(val))}</Text>
        </View>
      ))}
    </View>
  );
}

function Pic({ uri, size, round }: { uri?: string; size: number; round?: boolean }) {
  const t = useTheme();
  if (!uri) return null;
  return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: round ? size / 2 : 0, borderWidth: 1, borderColor: t.acc, backgroundColor: 'rgba(0,0,0,0.4)' }} resizeMode="cover" />;
}

function WdgCard({ a }: { a?: Account }) {
  const t = useTheme();
  const priv = usePrivacy();
  if (!a) return <Body mute small>Asking WDGWars…</Body>;
  if (!a.ok) return <Body mute small>{a.text}</Body>;
  return (
    <View style={{ gap: 8 }}>
      <View style={v.who}>
        {priv ? null : <Pic uri={a.avatar} size={44} round />}
        <View style={{ flex: 1 }}>
          <Text style={[v.name, { color: t.fg }]}>{priv ? HIDDEN : a.user}</Text>
          {a.fields?.Country ? <Body mute small>{String(a.fields.Country)}</Body> : null}
        </View>
      </View>
      {a.gang ? (
        <View style={[v.gang, { borderColor: a.gang.color ?? t.acc }]}>
          {a.gang.icon ? <Pic uri={a.gang.icon} size={56} /> : <View style={[v.noIcon, { borderColor: t.mute }]}><Text style={[v.label, { color: t.mute }]}>NO{'\n'}ICON</Text></View>}
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[v.label, { color: t.mute }]}>GANG</Text>
            <Text style={[v.name, { color: a.gang.color ?? t.acc }]}>{priv ? HIDDEN : a.gang.name}</Text>
            {a.gang.role ? <Body small>{a.gang.role}</Body> : null}
          </View>
        </View>
      ) : <Body mute small>Not in a gang.</Body>}
      {a.gang?.fields && Object.keys(a.gang.fields).length ? <View><Text style={[v.label, { color: t.mute }]}>GANG STATS</Text><FieldList fields={a.gang.fields} /></View> : null}
      <View><Text style={[v.label, { color: t.mute }]}>YOUR STATS</Text><FieldList fields={Object.fromEntries(Object.entries(a.fields ?? {}).filter(([k]) => k !== 'Country'))} /></View>
      {a.devices?.length ? (
        <View><Text style={[v.label, { color: t.mute }]}>DEVICES</Text>
          {a.devices.map((d) => <Leader key={d.name} label={d.name} value={`${d.total.toLocaleString()} · ${d.uploads} uploads`} />)}
        </View>
      ) : null}
      {a.badges?.length ? <Body mute small>{`${a.badges.length} badges: ${a.badges.join('  ')}`}</Body> : null}
    </View>
  );
}

/** One line for an account on the narrow layout. */
function AccountLine({ name, a, what }: { name: string; a?: Account; what: (a: Account) => string }) {
  const t = useTheme();
  const priv = usePrivacy();
  return (
    <View style={{ gap: 1 }}>
      <Text style={[v.label, { color: t.mute }]}>{name.toUpperCase()}</Text>
      <Text style={[v.file, { color: a?.ok ? t.fg : t.mute }]} numberOfLines={2}>{!a ? 'Asking…' : !a.ok ? (a.text ?? 'Not signed in') : priv ? 'Signed in' : what(a) || 'Signed in'}</Text>
    </View>
  );
}

function WardriftCard({ a }: { a?: Account }) {
  const t = useTheme();
  const priv = usePrivacy();
  if (!a) return <Body mute small>Asking WarDrift…</Body>;
  if (!a.ok) return <Body mute small>{a.text}</Body>;
  return (
    <View style={{ gap: 8 }}>
      <View style={v.who}>
        <Pic uri={a.character?.image} size={72} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[v.label, { color: t.mute }]}>CHARACTER</Text>
          <Text style={[v.name, { color: t.fg }]}>{priv ? HIDDEN : a.character?.name ?? a.user}</Text>
          <FieldList fields={a.character?.fields} />
        </View>
      </View>
      <View style={{ gap: 4 }}>
        <Text style={[v.label, { color: t.mute }]}>ARMOR LOADOUT</Text>
        {a.armor?.length ? a.armor.map((p) => (
          <View key={p.slot} style={v.armor}>
            <Pic uri={p.image} size={32} />
            <View style={{ flex: 1 }}><Leader label={p.slot} value={p.name} /><FieldList fields={p.fields} /></View>
          </View>
        )) : <Body mute small>Nothing equipped.</Body>}
      </View>
      {a.team ? (
        <View style={[v.gang, { borderColor: t.acc }]}>
          <Pic uri={a.team.icon} size={48} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[v.label, { color: t.mute }]}>TEAM</Text>
            <Text style={[v.name, { color: t.acc }]}>{priv ? HIDDEN : a.team.name}</Text>
            <FieldList fields={a.team.fields} />
          </View>
        </View>
      ) : <Body mute small>Not on a team.</Body>}
    </View>
  );
}

export function UploadsView() {
  const t = useTheme();
  const dense = useDense();
  // The full account cards get their own column only on a wide window; on the uConsole (1024 wide) they
  // shrink to a line each under the logs, so every panel fits without scrolling (user, 2026-12-24).
  const wide = useWindowDimensions().width >= 1280;
  const { s, error, act } = useUploads();
  const acc = useAccounts();
  const b = bridge();
  if (!b) return <Panel><Heading>UPLOADS</Heading><Body>Uploads run from the desktop app: the keys are in this computer's keyring.</Body></Panel>;
  const ready = (s?.services ?? []).filter((x) => x.ready);
  const waitingLogs = (s?.files ?? []).filter((f) => ready.some((x) => ['waiting', 'failed'].includes(f.per[x.id]?.status))).length;
  const waitingAc = Object.values(s?.adsb.pending ?? {}).reduce((x, y) => x + y, 0);
  const busy = !!s?.busy || !!s?.adsb.busy;
  return (
    <Screen>
      {/* One panel for everything that sends, so it fits without scrolling (user, 2026-12-24). */}
      <Panel flex={1}>
        <Heading>SEND</Heading>
        <Body small>{s ? `${waitingLogs} log${waitingLogs === 1 ? '' : 's'} and ${waitingAc.toLocaleString()} aircraft sightings still to send.` : 'Reading the logs…'}</Body>
        <View style={v.row}><HudButton primary label={busy ? 'Uploading…' : 'Upload everything'} disabled={busy || !s} onPress={() => act(() => b.run())} /></View>
        {s?.progress ? <Body small>{`${s.progress.service}: ${s.progress.file} (${s.progress.done + 1} of ${s.progress.total})`}</Body> : null}
        {error ? <Body bad small>{error}</Body> : null}
        <Text style={[v.label, { color: t.mute, marginTop: 4 }]}>WI-FI + BLUETOOTH</Text>
        {(s?.services ?? []).map((x) => {
          const r = s?.lastRun[x.id];
          return (
            <View key={x.id} style={{ gap: 2 }}>
              <View style={v.svcLine}>
                <Text style={[v.svcSmall, { color: x.ready ? t.fg : t.mute }]} numberOfLines={1}>{x.name}</Text>
                {x.ready ? <Tag kind={s?.pending[x.id] ? 'plain' : 'lime'}>{s?.pending[x.id] ? `${s.pending[x.id]} WAITING` : 'UP TO DATE'}</Tag> : <Tag>NO KEY</Tag>}
                {x.ready && s?.pending[x.id] ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => act(() => b.run(x.id))}><Text style={[v.sendLink, { color: busy ? t.mute : t.acc }]}>SEND ›</Text></Pressable> : null}
              </View>
              {r && !r.ok ? <Body small bad>{`${when(r.at)}: ${r.text}`}</Body> : null}
            </View>
          );
        })}
        <Text style={[v.label, { color: t.mute, marginTop: 4 }]}>ADS-B AIRCRAFT</Text>
        {Object.entries(s?.adsb.pending ?? {}).map(([k, n]) => {
          const r = s?.adsb.last[k];
          return (
            <View key={k} style={{ gap: 1 }}>
              <Leader label={ADSB_NAME[k] ?? (s?.services.find((x) => x.id === k)?.name || 'Your endpoint')} value={`${n.toLocaleString()} waiting`} />
              {r && !r.ok ? <Body small bad>{`${when(r.at)}: ${r.text}`}</Body> : null}
            </View>
          );
        })}
        {s?.adsb.last.all ? <Body small bad>{s.adsb.last.all.text}</Body> : null}
        <View style={v.row}><HudButton label={s?.adsb.busy ? 'Uploading…' : 'Send aircraft'} disabled={busy} onPress={() => act(() => b.adsb())} /></View>
        <Body mute small>A drive still recording waits until it stops.</Body>
      </Panel>
      <MissedLogs flex={1.5} />
      {wide
        ? <>
      <Panel flex={dense ? 1.3 : 1.6}>
        <Heading>{`LOGS · ${s?.files.length ?? 0}`}</Heading>
        <Body mute small>{s ? `Rune's drives (${s.drives})${s.master ? ` and the master log's waiting board logs (${s.master}/pending-upload)` : '. No master log found: board logs on the SIGIL drive show up when it is plugged in.'}` : ''}</Body>
        {s && !s.files.length ? <Body mute>No Wi-Fi or Bluetooth logs yet.</Body> : null}
        {(s?.files ?? []).map((f) => (
          <View key={f.file} style={[v.log, { borderColor: Object.values(f.per).some((p) => p.status === 'failed') ? t.bad : accA(0.25) }]}>
            <View style={v.svc}>
              <Text style={[v.file, { color: t.fg }]} numberOfLines={1}>{f.name}</Text>
              <Text style={[v.meta, { color: t.mute }]}>{`${f.rows.toLocaleString()} rows · ${(f.size / 1024).toFixed(0)} KB · ${f.source}`}</Text>
            </View>
            <View style={v.tags}>
              {(s?.services ?? []).filter((x) => x.ready).map((x) => {
                const p = f.per[x.id];
                const st = STATUS[p?.status ?? 'waiting'];
                return <View key={x.id} style={v.tagCell}><Text style={[v.meta, { color: t.mute }]}>{x.name}</Text><Tag kind={st.kind}>{st.label}</Tag></View>;
              })}
            </View>
            {Object.entries(f.per).filter(([, p]) => p.status === 'failed' && p.text).map(([k, p]) => <Body key={k} bad small>{p.text}</Body>)}
          </View>
        ))}
      </Panel>
      <Col flex={dense ? 1.5 : 1}>
        <Panel>
          <Heading>WDGWARS</Heading>
          <WdgCard a={acc.a?.wdgwars} />
        </Panel>
        <Panel>
          <Heading>WARDRIFT</Heading>
          <WardriftCard a={acc.a?.wardrift} />
          <View style={v.row}><HudButton label={acc.busy ? 'Asking…' : 'Refresh accounts'} disabled={acc.busy} onPress={acc.reload} /></View>
        </Panel>
      </Col>
          </>
        : <Col flex={1.3}>
        <Panel flex={2.6}>
          <Heading>{`LOGS · ${s?.files.length ?? 0}`}</Heading>
          <Body mute small>{s ? `Rune's drives (${s.drives})${s.master ? ` and the master log's waiting board logs (${s.master}/pending-upload)` : '. No master log found: board logs on the SIGIL drive show up when it is plugged in.'}` : ''}</Body>
          {s && !s.files.length ? <Body mute>No Wi-Fi or Bluetooth logs yet.</Body> : null}
          {(s?.files ?? []).map((f) => (
            <View key={f.file} style={[v.log, { borderColor: Object.values(f.per).some((p) => p.status === 'failed') ? t.bad : accA(0.25) }]}>
              <View style={v.svc}>
                <Text style={[v.file, { color: t.fg }]} numberOfLines={1}>{f.name}</Text>
                <Text style={[v.meta, { color: t.mute }]}>{`${f.rows.toLocaleString()} rows · ${(f.size / 1024).toFixed(0)} KB · ${f.source}`}</Text>
              </View>
              <View style={v.tags}>
                {(s?.services ?? []).filter((x) => x.ready).map((x) => {
                  const p = f.per[x.id];
                  const st = STATUS[p?.status ?? 'waiting'];
                  return <View key={x.id} style={v.tagCell}><Text style={[v.meta, { color: t.mute }]}>{x.name}</Text><Tag kind={st.kind}>{st.label}</Tag></View>;
                })}
              </View>
              {Object.entries(f.per).filter(([, p]) => p.status === 'failed' && p.text).map(([k, p]) => <Body key={k} bad small>{p.text}</Body>)}
            </View>
          ))}
        </Panel>
          <Panel flex={1.55}>
            <Heading>ACCOUNTS</Heading>
            <AccountLine name="WDGWars" a={acc.a?.wdgwars} what={(x) => [x.user, x.gang ? `${x.gang.name}${x.gang.role ? ` (${x.gang.role})` : ''}` : ''].filter(Boolean).join(' · ')} />
            <AccountLine name="WarDrift" a={acc.a?.wardrift} what={(x) => { const f = x.character?.fields ?? {}; const lv = Object.entries(f).find(([k]) => /^level$/i.test(k))?.[1]; return [x.character?.name ?? x.user, lv != null ? `Level ${lv}` : ''].filter(Boolean).join(' · '); }} />
            <View style={v.row}><HudButton label={acc.busy ? 'Asking…' : 'Refresh accounts'} disabled={acc.busy} onPress={acc.reload} /></View>
          </Panel>
        </Col>}
    </Screen>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  svc: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  svcName: { fontFamily: MONO_MED, fontSize: 14, flexShrink: 1, minWidth: 90 },
  svcLine: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  svcSmall: { fontFamily: MONO_MED, fontSize: 12, minWidth: 64 },
  sendLink: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1, paddingVertical: 3 },
  log: { borderWidth: 1, borderLeftWidth: 3, padding: 8, gap: 4, backgroundColor: 'rgba(0,0,0,0.3)' },
  file: { fontFamily: MONO_MED, fontSize: 13, flexShrink: 1 },
  meta: { fontFamily: MONO, fontSize: 11 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tagCell: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontFamily: MONO_MED, fontSize: 16 },
  label: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  gang: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderLeftWidth: 4, padding: 8, backgroundColor: 'rgba(0,0,0,0.3)' },
  noIcon: { width: 56, height: 56, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  armor: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tile: { flexGrow: 1, flexBasis: 110, borderWidth: 1, paddingHorizontal: 5, paddingVertical: 2 },
  tileLabel: { fontFamily: MONO, fontSize: 10 },
  tileValue: { fontFamily: MONO_MED, fontSize: 13 },
});
