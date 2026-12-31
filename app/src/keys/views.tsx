// Settings > API Keys: one slot per upload service (WiGLE, WDGWars, WarDrift, DroneMapper) and your own
// endpoints. Keys go to the system keyring (desktop/keys.js); this page never gets them back, only
// whether each is set and its last 4 characters.
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Heading, HudButton, Panel, Screen, Tag, useDense } from '../hudkit';
import { MONO, MONO_MED, useTheme, accA } from '../ui';
import { AddKeysFromPhone } from './portal';

type Slot = { id: string; name: string; site?: string; sends: string; fields: Record<string, string | null>; url?: string; header?: string; builtin: boolean };
type Bridge = {
  list(): Promise<Slot[]>; set(slot: string, field: string, value: string): Promise<Slot[]>; remove(slot: string): Promise<Slot[]>;
  endpoint(e: { id?: string; name: string; url: string; header: string; sends: string }): Promise<Slot[]>; test(slot: string): Promise<{ ok: boolean; text: string }>;
  wardriftSession(): Promise<WdSession>; wardriftSignIn(user: string, pass: string): Promise<WdSession>; wardriftSignOut(): Promise<WdSession>;
};
type WdSession = { signedIn: boolean; user?: string; expires?: string };
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeKeys : undefined);
const FIELD: Record<string, string> = { key: 'API key', name: 'API name', token: 'Token' };
const WHERE: Record<string, string> = {
  wigle: 'On wigle.net, your Account page: the "API Name" and "API Token".',
  wdgwars: 'On wdgwars.pl, your profile page: make a key just for Rune, so it can be revoked on its own.',
  wardrift: 'On wardrift.net, your account settings: the key starts with wdk_.',
  dronemapper: 'From DroneMapper by Ekomsaviour: its API key, and the upload URL it gives you.',
  opencellid: 'Optional, not an upload. On opencellid.org, register for a free key: Rune then looks up where the towers of the cells you hear really are, instead of estimating. Each lookup tells OpenCelliD a cell you heard.',
  github: 'Optional. Updates work without it; a token only lifts GitHub\'s hourly limit on update checks. A fine-grained token with public repositories, read-only, is plenty.',
};
const SENDS: Record<string, string> = { 'wigle-csv': 'Wi-Fi + Bluetooth (WiGLE CSV)', 'adsb-json': 'ADS-B aircraft (JSON)' };
const HEADER: Record<string, string> = { 'x-api-key': 'X-API-Key header', bearer: 'Authorization: Bearer' };

function Input({ value, onChange, placeholder, secret }: { value: string; onChange: (v: string) => void; placeholder: string; secret?: boolean }) {
  const t = useTheme();
  return <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={t.mute} secureTextEntry={secret}
    autoCapitalize="none" autoCorrect={false} style={[v.input, { color: t.fg, borderColor: accA(0.35) }]} />;
}

function Choice({ options, value, onChange }: { options: Record<string, string>; value: string; onChange: (v: string) => void }) {
  const t = useTheme();
  return (
    <View style={v.row}>
      {Object.entries(options).map(([k, label]) => (
        <Pressable key={k} onPress={() => onChange(k)} accessibilityRole="radio" accessibilityState={{ checked: value === k }}
          style={[v.choice, { borderColor: value === k ? t.acc : 'rgba(255,255,255,0.15)', backgroundColor: value === k ? accA(0.12) : 'transparent' }]}>
          <Text style={[v.choiceText, { color: value === k ? t.fg : t.mute }]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function SlotCard({ s, onChange }: { s: Slot; onChange: (l: Slot[]) => void }) {
  const t = useTheme();
  const b = bridge()!;
  const [vals, setVals] = useState<Record<string, string>>({});
  const [url, setUrl] = useState(s.url ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = Object.values(s.fields).every(Boolean);
  const run = async (fn: () => Promise<Slot[] | void>) => {
    setBusy(true); setMsg(null);
    try { const l = await fn(); if (l) onChange(l); } catch (e: any) { setMsg({ ok: false, text: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    let l: Slot[] | undefined;
    if (s.url !== undefined && url !== (s.url ?? '')) l = await b.endpoint({ id: s.id, name: s.name, url, header: s.header ?? '', sends: '' });
    for (const [f, val] of Object.entries(vals)) if (val.trim()) l = await b.set(s.id, f, val);
    setVals({});
    if (l) setMsg({ ok: true, text: 'Saved to the system keyring.' });
    return l;
  });
  return (
    <View style={[v.card, { borderColor: set ? t.acc : 'rgba(255,255,255,0.12)' }]}>
      <View style={v.head}>
        <Text style={[v.title, { color: t.fg }]} numberOfLines={1}>{s.name}</Text>
        <Tag kind={set ? 'lime' : 'plain'}>{set ? 'SET' : 'NOT SET'}</Tag>
      </View>
      <Body mute small>{s.builtin ? `Sends ${s.sends}.` : `${SENDS[s.sends] ?? s.sends} · ${HEADER[s.header ?? ''] ?? ''} · ${s.url}`}</Body>
      {WHERE[s.id] ? <Body small>{WHERE[s.id]}</Body> : null}
      {s.site ? <Text style={[v.link, { color: t.acc }]} onPress={() => Linking.openURL(s.site!)} accessibilityRole="link">{s.site} ↗</Text> : null}
      {Object.entries(s.fields).map(([f, h]) => (
        <View key={f} style={{ gap: 2 }}>
          <Text style={[v.label, { color: t.mute }]}>{FIELD[f] ?? f}{h ? `  (saved, ends ${h})` : ''}</Text>
          <Input value={vals[f] ?? ''} onChange={(x) => setVals({ ...vals, [f]: x })} placeholder={h ? 'paste a new one to replace it' : `paste the ${FIELD[f] ?? f}`} secret={f !== 'name'} />
        </View>
      ))}
      {s.url !== undefined && s.builtin ? (
        <View style={{ gap: 2 }}>
          <Text style={[v.label, { color: t.mute }]}>UPLOAD URL</Text>
          <Input value={url} onChange={setUrl} placeholder="https://…" />
        </View>
      ) : null}
      <View style={v.row}>
        <HudButton primary label="Save" disabled={busy || (!Object.values(vals).some((x) => x.trim()) && url === (s.url ?? ''))} onPress={save} />
        <HudButton label="Test" disabled={busy || !set} onPress={() => run(async () => { setMsg(await b.test(s.id)); })} />
        {set || !s.builtin ? <HudButton danger label={s.builtin ? 'Remove key' : 'Delete'} disabled={busy} onPress={() => run(() => b.remove(s.id))} /> : null}
      </View>
      {msg ? <Body small bad={!msg.ok} good={msg.ok}>{msg.text}</Body> : null}
      {s.id === 'wardrift' ? <WardriftSignIn /> : null}
    </View>
  );
}

// WarDrift: its API key only uploads. The character, armor and guild on SIGINT > Uploads need a
// signed-in session: the password goes to WarDrift once and is never saved, only the session.
function WardriftSignIn() {
  const t = useTheme();
  const b = bridge()!;
  const [s, setS] = useState<WdSession | null>(null);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { b.wardriftSession().then(setS, () => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const go = async (fn: () => Promise<WdSession>) => {
    setBusy(true); setErr('');
    try { setS(await fn()); setPass(''); } catch (e: any) { setErr(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } finally { setBusy(false); }
  };
  return (
    <View style={{ gap: 4, borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.1)', paddingTop: 6 }}>
      <Text style={[v.label, { color: t.mute }]}>WARDRIFT SIGN-IN (CHARACTER, ARMOR, GUILD)</Text>
      {s?.signedIn ? (
        <>
          <Body small good>{`Signed in as ${s.user || 'you'}${s.expires ? ` until ${new Date(s.expires).toLocaleDateString()}` : ''}. SIGINT > Uploads shows your character.`}</Body>
          <View style={v.row}><HudButton label="Sign out" disabled={busy} onPress={() => go(() => b.wardriftSignOut())} /></View>
        </>
      ) : (
        <>
          <Body small>The key above only uploads. To show your character, armor and guild, sign in once: the password goes straight to WarDrift and is not saved; Rune keeps only the session, in the keyring.</Body>
          <Input value={user} onChange={setUser} placeholder="WarDrift username" />
          <Input value={pass} onChange={setPass} placeholder="password" secret />
          <View style={v.row}><HudButton primary label={busy ? 'Signing in…' : 'Sign in'} disabled={busy || !user.trim() || !pass} onPress={() => go(() => b.wardriftSignIn(user, pass))} /></View>
        </>
      )}
      {err ? <Body bad small>{err}</Body> : null}
    </View>
  );
}

function NewEndpoint({ onDone }: { onDone: (l?: Slot[]) => void }) {
  const t = useTheme();
  const b = bridge()!;
  const [e, setE] = useState({ name: '', url: 'https://', header: 'x-api-key', sends: 'wigle-csv', key: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    try {
      let l = await b.endpoint({ name: e.name, url: e.url, header: e.header, sends: e.sends });
      const made = l.filter((x) => !x.builtin && x.name === e.name.trim()).pop();
      if (made && e.key.trim()) l = await b.set(made.id, 'key', e.key);
      onDone(l);
    } catch (x: any) { setErr(String(x?.message ?? x).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  };
  return (
    <View style={[v.card, { borderColor: t.acc, gap: 6 }]}>
      <Text style={[v.title, { color: t.acc2 }]}>NEW ENDPOINT</Text>
      <Input value={e.name} onChange={(x) => setE({ ...e, name: x })} placeholder="Name (e.g. my server)" />
      <Input value={e.url} onChange={(x) => setE({ ...e, url: x })} placeholder="https://…" />
      <Text style={[v.label, { color: t.mute }]}>HOW THE KEY IS SENT</Text>
      <Choice options={HEADER} value={e.header} onChange={(x) => setE({ ...e, header: x })} />
      <Text style={[v.label, { color: t.mute }]}>WHAT RUNE SENDS</Text>
      <Choice options={SENDS} value={e.sends} onChange={(x) => setE({ ...e, sends: x })} />
      <Input value={e.key} onChange={(x) => setE({ ...e, key: x })} placeholder="API key (optional now)" secret />
      <View style={v.row}>
        <HudButton primary label="Add" disabled={!e.name.trim() || !/^https:\/\/./.test(e.url)} onPress={save} />
        <HudButton label="Cancel" onPress={() => onDone()} />
      </View>
      {err ? <Body bad small>{err}</Body> : null}
    </View>
  );
}

export function ApiKeysView() {
  const t = useTheme();
  const dense = useDense();
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const reload = () => { bridge()?.list().then(setSlots, (e) => setError(String(e?.message ?? e))); };
  useEffect(reload, []);
  if (!bridge()) return <Panel><Heading>API KEYS</Heading><Body>API keys are kept in this computer's keyring: the desktop app only.</Body></Panel>;
  const builtin = (slots ?? []).filter((s) => s.builtin), custom = (slots ?? []).filter((s) => !s.builtin);
  return (
    <Screen>
      <Panel flex={dense ? 2.6 : 1.6}>
        <Heading>API KEYS</Heading>
        <Body small>Get each key from that site's account settings and paste it here. Keys are saved in this computer's keyring (GNOME Keyring), never in a file, and Rune never shows them again: only the last 4 characters.</Body>
        <AddKeysFromPhone onSaved={reload} />
        {error ? <Body bad small>{error}</Body> : null}
        {!slots && !error ? <Body mute small>Reading the keyring…</Body> : null}
        <View style={v.grid}>
          {builtin.map((s) => <View key={s.id} style={[v.cell, dense && { flexBasis: 230 }]}><SlotCard s={s} onChange={setSlots} /></View>)}
        </View>
      </Panel>
      <Panel>
        <Heading>{`YOUR ENDPOINTS · ${custom.length}`}</Heading>
        <Body small>Send your logs to any other service or your own server. The URL must be HTTPS.</Body>
        {custom.map((s) => <SlotCard key={s.id} s={s} onChange={setSlots} />)}
        {adding ? <NewEndpoint onDone={(l) => { if (l) setSlots(l); setAdding(false); }} /> : (
          <Pressable onPress={() => setAdding(true)} accessibilityRole="button" accessibilityLabel="Add an endpoint">
            {({ hovered }: any) => (
              <View style={[v.plus, { borderColor: hovered ? t.acc : accA(0.35) }]}>
                <Text style={[v.plusText, { color: t.acc }]}>+</Text>
                <Text style={[v.label, { color: t.fg }]}>ADD AN ENDPOINT</Text>
              </View>
            )}
          </Pressable>
        )}
      </Panel>
    </Screen>
  );
}

const v = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cell: { flexGrow: 1, flexBasis: 300 },
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 12, gap: 6, backgroundColor: 'rgba(0,0,0,0.3)' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontFamily: MONO_MED, fontSize: 15, flexShrink: 1 },
  label: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8 },
  link: { fontFamily: MONO, fontSize: 12 },
  input: { fontFamily: MONO, fontSize: 13, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: 'rgba(10,10,13,0.94)' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  choice: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4 },
  choiceText: { fontFamily: MONO, fontSize: 12 },
  plus: { borderWidth: 1, borderStyle: 'dashed', padding: 16, alignItems: 'center', gap: 4 },
  plusText: { fontFamily: MONO_MED, fontSize: 32, lineHeight: 34 },
});
