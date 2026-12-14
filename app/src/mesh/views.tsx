// SIGINT > Mesh: Meshtastic and MeshCore channel messages through this computer's LoRa radio.
// Channels on the left (with what's unread), the selected channel's conversation in the middle,
// and the radio on the right: listening mode, your node's name, and transmit (off until you turn
// it on; LoRa Tunnel then keeps to the region's power cap, airtime budget and send interval).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Check, Col, Heading, HudButton, Leader, Panel, Rule, Screen, Tag, useDense } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { HIDDEN, usePrivacy } from '../privacy';
import { getLora, loraLive, runLora, subscribeLora } from '../lora/store';
import { MeshChannel, MeshMsg, Protocol, chanKey, meshBridge, meshClear, meshRead, meshSend, meshSet, randomKey, useMesh } from './store';
import { SetupCommand } from '../setupcmd';

const NET: Record<Protocol, string> = { meshtastic: 'MESHTASTIC', meshcore: 'MESHCORE' };
const MODE_LABEL: Record<string, string> = { meshtastic: 'Meshtastic', meshcore: 'MeshCore', both: 'Both (30 s each)' };
const MAX_CUSTOM = 8;

function Chip({ label, on, onPress, disabled }: { label: string; on: boolean; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: on, disabled }}
      style={({ focused, hovered }: any) => [v.chip, { opacity: disabled ? 0.4 : 1, borderColor: on ? t.acc : t.line, backgroundColor: on ? t.acc : hovered || focused ? 'rgba(200,255,46,0.12)' : 'transparent' }]}>
      <Text style={[v.chipText, { color: on ? '#000' : t.fg }]}>{label}</Text>
    </Pressable>
  );
}

function useLora() {
  const [s, setS] = useState(getLora());
  useEffect(() => subscribeLora(setS), []);
  return s;
}

const when = (t: number) => {
  const d = new Date(t * 1000), now = new Date();
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${hm}`;
};
const statusText = (m: MeshMsg) => m.status === 'failed' ? `failed${m.error ? `: ${m.error}` : ''}`
  : m.status === 'relayed' ? `relayed · heard ${m.heard}×` : m.status === 'sent' ? 'sent' : m.status === 'queued' ? 'sending…' : '';

export function MeshView() {
  const t = useTheme();
  const dense = useDense();
  const priv = usePrivacy();
  const m = useMesh();
  const lora = useLora();
  const [sel, setSel] = useState<{ p: Protocol; c: string } | null>(null);
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);   // Clear history asks once more
  const scroll = useRef<{ scrollToEnd(o?: { animated?: boolean }): void } | null>(null);

  const s = m.settings;
  const chans = useMemo(() => {
    const out: { p: Protocol; ch: MeshChannel }[] = [];
    if (s) for (const p of ['meshtastic', 'meshcore'] as Protocol[]) for (const ch of s.channels[p]) out.push({ p, ch });
    // Channels heard in the history that are no longer configured still show, so old messages stay reachable.
    for (const msg of m.messages) if (!out.some((x) => x.p === msg.protocol && x.ch.name === msg.channel)) out.push({ p: msg.protocol, ch: { name: msg.channel } });
    return out;
  }, [s, m.messages]);
  const cur = sel && chans.some((x) => x.p === sel.p && x.ch.name === sel.c) ? sel : chans[0] ? { p: chans[0].p, c: chans[0].ch.name } : null;
  const convo = useMemo(() => (cur ? m.messages.filter((x) => x.protocol === cur.p && x.channel === cur.c) : []), [m.messages, cur?.p, cur?.c]);
  const unread = (p: Protocol, c: string) => m.messages.filter((x) => x.protocol === p && x.channel === c && !x.outgoing && x.time > (m.read[chanKey(p, c)] ?? 0)).length;

  // Opening a channel marks it read; new messages in it while open do too.
  const newest = convo.length ? convo[convo.length - 1].time : 0;
  useEffect(() => { if (cur && newest) meshRead(cur.p, cur.c, newest); }, [cur?.p, cur?.c, newest]);
  useEffect(() => { setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 50); }, [cur?.p, cur?.c, convo.length]);
  useEffect(() => { setConfirmClear(false); }, [cur?.p, cur?.c]);

  if (!meshBridge()) return <Screen><Panel><Heading>MESH</Heading><Body mute>Mesh messaging needs Rune on the uConsole with the AIO's LoRa radio.</Body></Panel></Screen>;

  const live = loraLive(lora);
  const max = cur && s ? (cur.p === 'meshcore' ? s.text_max.meshcore - (new TextEncoder().encode(s.shown_name).length + 2) : s.text_max.meshtastic) : 200;
  const bytes = new TextEncoder().encode(draft).length;
  const canSend = !!cur && !!draft.trim() && bytes <= max && live && !!s?.tx_enabled && !sending;
  const submit = async () => {
    if (!cur || !canSend) return;
    setSending(true); setErr(null);
    const e = await meshSend(cur.p, cur.c, draft.trim());
    setSending(false);
    if (e) setErr(e); else setDraft('');
  };

  return (
    <Screen>
      <Col flex={dense ? 1 : 0.9}>
        <Panel flex={1.4}>
          <Heading>CHANNELS</Heading>
          {!s && !m.messages.length ? <Body mute small>{!live ? 'Start the LoRa radio (right) to see your channels.' : m.controlError ? 'The LoRa service needs the update with messaging (see Radio).' : 'Loading…'}</Body> : null}
          {(['meshtastic', 'meshcore'] as Protocol[]).map((p) => {
            const list = chans.filter((x) => x.p === p);
            if (!list.length) return null;
            return (
              <View key={p} style={{ gap: 3 }}>
                <Text style={[v.net, { color: t.acc2 }]}>{NET[p]}</Text>
                {list.map(({ ch }) => {
                  const on = cur?.p === p && cur.c === ch.name;
                  const n = unread(p, ch.name);
                  return (
                    <Pressable key={ch.name} onPress={() => { setSel({ p, c: ch.name }); setErr(null); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                      style={({ hovered, focused }: any) => [v.chan, { borderColor: on ? t.acc : t.line, backgroundColor: on ? 'rgba(200,255,46,0.14)' : hovered || focused ? 'rgba(200,255,46,0.07)' : 'transparent' }]}>
                      <Text style={[v.chanName, { color: on ? t.acc : t.fg }]} numberOfLines={1}>{ch.name}</Text>
                      {ch.builtin ? <Text style={[v.meta, { color: t.mute }]}>default</Text> : ch.hashtag ? <Text style={[v.meta, { color: t.mute }]}>hashtag</Text> : ch.key ? <Text style={[v.meta, { color: t.mute }]}>private</Text> : <Text style={[v.meta, { color: t.mute }]}>old</Text>}
                      {n ? <Tag kind="pink">{String(n)}</Tag> : null}
                    </Pressable>
                  );
                })}
              </View>
            );
          })}
        </Panel>
        <ChannelEditor sel={cur} />
      </Col>

      <Panel flex={dense ? 1.9 : 2} style={{ flexGrow: 1 }}>
        <Heading>{cur ? `${cur.c} · ${NET[cur.p]}` : 'MESSAGES'}</Heading>
        <View style={{ flex: 1, minHeight: 160 }}>
          <ScrollView ref={scroll as any} style={{ flex: 1 }} contentContainerStyle={{ gap: 6, paddingBottom: 4 }}>
            {!convo.length ? <Body mute small>{cur ? 'No messages on this channel yet. Messages show here as the radio hears them.' : 'Pick a channel.'}</Body> : null}
            {convo.map((x) => (
              <View key={`${x.time}-${x.from}-${x.text}`} style={[v.msg, x.outgoing ? [v.mine, { borderColor: t.acc }] : { borderColor: t.line }]}>
                <View style={v.msgHead}>
                  <Text style={[v.from, { color: x.outgoing ? t.acc : t.acc2 }]} numberOfLines={1}>{x.outgoing ? 'You' : priv ? HIDDEN : x.from || 'unknown'}</Text>
                  <Text style={[v.meta, { color: t.mute }]}>{when(x.time)}{x.rssi != null && !x.outgoing ? ` · ${Math.round(x.rssi)} dBm` : ''}</Text>
                </View>
                <Text style={[v.text, { color: t.fg }]} selectable>{x.text}</Text>
                {x.outgoing ? <Text style={[v.meta, { color: x.status === 'failed' ? t.bad : t.mute }]}>{statusText(x)}</Text> : null}
              </View>
            ))}
          </ScrollView>
        </View>
        <Rule />
        <View style={v.row}>
          <TextInput value={draft} onChangeText={(x) => { setDraft(x); setErr(null); }} onSubmitEditing={submit} blurOnSubmit={false}
            placeholder={!s?.tx_enabled ? 'Turn on transmit (right) to send' : cur ? `Message ${cur.c}` : 'Pick a channel'} placeholderTextColor={t.mute}
            editable={!!cur} accessibilityLabel="Message" style={[v.input, { color: t.fg, borderColor: bytes > max ? t.bad : t.line }]} />
          <HudButton label={sending ? 'Sending…' : 'Send'} primary disabled={!canSend} onPress={submit} />
        </View>
        <View style={v.row}>
          <Text style={[v.meta, { color: bytes > max ? t.bad : t.mute }]}>{bytes}/{max} bytes</Text>
          {err ? <Text style={[v.meta, { color: t.bad, flex: 1 }]}>{err}</Text> : <View style={{ flex: 1 }} />}
          {cur && convo.length ? (confirmClear
            ? <><HudButton label={`Delete all ${convo.length} here`} danger onPress={() => { setConfirmClear(false); meshClear(cur.p, cur.c); }} /><HudButton label="Keep" onPress={() => setConfirmClear(false)} /></>
            : <HudButton label="Clear history" onPress={() => setConfirmClear(true)} />) : null}
        </View>
      </Panel>

      <Col flex={dense ? 1 : 0.9}>
        <RadioPanel live={live} />
      </Col>
    </Screen>
  );
}

function RadioPanel({ live }: { live: boolean }) {
  const t = useTheme();
  const { settings: s, controlError } = useMesh();
  const lora = useLora();
  const [name, setName] = useState<string | null>(null);
  const [short, setShort] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const apply = async (patch: Record<string, unknown>) => { setBusy(true); setErr(await meshSet(patch)); setBusy(false); };
  const st = lora.status;
  const state = !lora.installed ? 'not installed' : live ? 'listening' : lora.active === 'active' ? (st?.state ?? 'starting') : 'stopped';
  return (
    <Panel>
      <Heading>RADIO</Heading>
      <View style={v.row}>
        <Tag kind={live ? 'lime' : 'plain'}>{state.toUpperCase()}</Tag>
        {lora.installed ? <HudButton label={lora.active === 'active' ? 'Stop radio' : 'Start radio'} disabled={lora.busy} onPress={() => runLora(lora.active !== 'active')} /> : null}
      </View>
      {st?.error ? <Body bad small>{st.error}</Body> : null}
      {lora.error ? <Body bad small>{lora.error}</Body> : null}
      {!lora.installed && lora.installed !== null ? <View style={{ gap: 4 }}><Body mute small>The LoRa service is not installed. Install it with:</Body><SetupCommand name="install-lora" /></View> : null}
      {st?.profile?.label ? <Leader label="On" value={`${st.profile.label}${st.profile.frequency_hz ? ` · ${(st.profile.frequency_hz / 1e6).toFixed(3)} MHz` : ''}`} /> : null}
      {s ? (
        <>
          <Leader label="Region" value={s.region || 'not set'} />
          <Text style={[v.label, { color: t.mute }]}>LISTEN TO</Text>
          <View style={v.row}>{s.modes.filter((x) => MODE_LABEL[x]).map((x) => <Chip key={x} label={MODE_LABEL[x]} on={s.mode === x} disabled={busy} onPress={() => apply({ mode: x })} />)}</View>
          <Body mute small>One radio: on Both it spends 30 s on each, so it can miss messages on the other.</Body>
          <Rule />
          <Text style={[v.label, { color: t.mute }]}>YOUR NODE</Text>
          <View style={v.row}>
            <TextInput value={name ?? s.node_name} onChangeText={setName} placeholder={s.shown_name} placeholderTextColor={t.mute} maxLength={32} accessibilityLabel="Node name" style={[v.input, { color: t.fg, borderColor: t.line }]} />
            <TextInput value={short ?? s.node_short} onChangeText={setShort} placeholder={s.shown_short} placeholderTextColor={t.mute} maxLength={4} accessibilityLabel="Short name" style={[v.input, { flex: 0, width: 64, minWidth: 64, color: t.fg, borderColor: t.line }]} />
          </View>
          <View style={v.row}>
            <HudButton label="Save name" disabled={busy || (name == null && short == null)} onPress={async () => { await apply({ node_name: (name ?? s.node_name).trim(), node_short: (short ?? s.node_short).trim() }); setName(null); setShort(null); }} />
            {s.node_number ? <Text style={[v.meta, { color: t.mute }]}>!{s.node_number.toString(16).padStart(8, '0')}</Text> : null}
          </View>
          <Rule />
          <Check checked={s.tx_enabled} disabled={busy} label="Transmit (send messages)" onChange={(on) => apply({ tx_enabled: on })} />
          <Body mute small>{`Off until you turn it on. Up to ${Math.min(s.tx_power_dbm, s.power_cap)} dBm (cap ${s.power_cap} dBm in ${s.region || 'this region'}), ${s.duty}% duty cycle, a few seconds between messages.`}</Body>
          <View style={v.meter}>
            <Text style={[v.label, { color: t.mute, width: 64 }]}>POWER</Text>
            <HudButton label="−" disabled={busy || s.tx_power_dbm <= 2} onPress={() => apply({ tx_power_dbm: s.tx_power_dbm - 1 })} />
            <Text style={[v.meta, { color: t.fg, flex: 1, textAlign: 'center' }]}>{s.tx_power_dbm} dBm</Text>
            <HudButton label="+" disabled={busy || s.tx_power_dbm >= s.power_cap} onPress={() => apply({ tx_power_dbm: s.tx_power_dbm + 1 })} />
          </View>
          <View style={v.meter}>
            <Text style={[v.label, { color: t.mute, width: 64 }]}>HOPS</Text>
            <HudButton label="−" disabled={busy || s.hop_limit <= 1} onPress={() => apply({ hop_limit: s.hop_limit - 1 })} />
            <Text style={[v.meta, { color: t.fg, flex: 1, textAlign: 'center' }]}>{s.hop_limit}</Text>
            <HudButton label="+" disabled={busy || s.hop_limit >= 7} onPress={() => apply({ hop_limit: s.hop_limit + 1 })} />
          </View>
          <Leader label="Airtime this hour" value={`${s.airtime_used.toFixed(1)} s`} />
        </>
      ) : !live ? <Body mute small>Start the radio to change these.</Body> : controlError ? (
        <View style={{ gap: 4 }}><Body mute small>{`No messaging yet: ${controlError}. Update the LoRa service (it restarts by itself):`}</Body><SetupCommand name="install-lora" /></View>
      ) : <Body mute small>Loading…</Body>}
      {err ? <Body bad small>{err}</Body> : null}
    </Panel>
  );
}

// Add a channel, or share / remove the selected one.
function ChannelEditor({ sel }: { sel: { p: Protocol; c: string } | null }) {
  const t = useTheme();
  const { settings: s } = useMesh();
  const [p, setP] = useState<Protocol>('meshtastic');
  const [kind, setKind] = useState<'key' | 'hashtag'>('key');
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);
  useEffect(() => setShowKey(false), [sel?.p, sel?.c]);
  if (!s) return null;

  const chosen = sel ? s.channels[sel.p].find((x) => x.name === sel.c) : undefined;
  const keysOf = (q: Protocol) => (q === 'meshtastic' ? 'meshtastic_keys' : 'meshcore_keys');
  const custom = (q: Protocol) => s.channels[q].filter((x) => !x.builtin && !x.hashtag).map((x) => ({ name: x.name, key: x.key! }));
  const tags = s.channels.meshcore.filter((x) => x.hashtag).map((x) => x.name);
  const hash = p === 'meshcore' && kind === 'hashtag';
  const count = p === 'meshtastic' ? custom('meshtastic').length : hash ? tags.length : custom('meshcore').length;

  const add = async () => {
    const n = name.trim();
    if (!n) { setErr('Name the channel'); return; }
    // Names pick the channel when sending and removing: no two the same on one network.
    const full = hash && !n.startsWith('#') ? `#${n}` : n;
    if (s.channels[p].some((x) => x.name.toLowerCase() === full.toLowerCase())) { setErr(`There is already a ${p === 'meshtastic' ? 'Meshtastic' : 'MeshCore'} channel called ${full}`); return; }
    let patch: Record<string, unknown>;
    if (hash) patch = { meshcore_hashtags: [...tags, full] };
    else patch = { [keysOf(p)]: [...custom(p), { name: n, key: key.trim() || randomKey() }] };
    setBusy(true); const e = await meshSet(patch); setBusy(false);
    setErr(e); if (!e) { setName(''); setKey(''); }
  };
  const remove = async () => {
    if (!sel || !chosen) return;
    const patch = chosen.hashtag ? { meshcore_hashtags: tags.filter((x) => x !== chosen.name) } : { [keysOf(sel.p)]: custom(sel.p).filter((x) => x.name !== chosen.name) };
    setBusy(true); setErr(await meshSet(patch)); setBusy(false);
  };

  return (
    <Panel>
      <Heading>MANAGE CHANNELS</Heading>
      {chosen && !chosen.builtin ? (
        <View style={{ gap: 5 }}>
          <Text style={[v.label, { color: t.mute }]}>{`${sel!.c.toUpperCase()} · ${NET[sel!.p]}`}</Text>
          {chosen.hashtag ? <Body mute small>Anyone who joins {chosen.name} on MeshCore can read it: its key comes from its name.</Body> : (
            <>
              {showKey ? <Text style={[v.key, { color: t.fg, borderColor: t.line }]} selectable>{chosen.key}</Text> : null}
              <Body mute small>Share the key (base64) with whoever should read this channel; same name, same key.</Body>
            </>
          )}
          <View style={v.row}>
            {!chosen.hashtag ? <HudButton label={showKey ? 'Hide key' : 'Show key'} onPress={() => setShowKey(!showKey)} /> : null}
            <HudButton label="Remove channel" danger disabled={busy} onPress={remove} />
          </View>
          <Rule />
        </View>
      ) : null}
      <Text style={[v.label, { color: t.mute }]}>NEW CHANNEL</Text>
      <View style={v.row}>
        <Chip label="Meshtastic" on={p === 'meshtastic'} onPress={() => { setP('meshtastic'); setKind('key'); }} />
        <Chip label="MeshCore" on={p === 'meshcore'} onPress={() => setP('meshcore')} />
      </View>
      {p === 'meshcore' ? (
        <View style={v.row}>
          <Chip label="Private (key)" on={kind === 'key'} onPress={() => setKind('key')} />
          <Chip label="Hashtag (#name)" on={kind === 'hashtag'} onPress={() => setKind('hashtag')} />
        </View>
      ) : null}
      <TextInput value={name} onChangeText={(x) => { setName(x); setErr(null); }} placeholder={hash ? '#channel' : 'Channel name'} placeholderTextColor={t.mute} maxLength={32}
        accessibilityLabel="Channel name" style={[v.input, { flex: 0, color: t.fg, borderColor: t.line }]} />
      {!hash ? (
        <View style={v.row}>
          <TextInput value={key} onChangeText={(x) => { setKey(x); setErr(null); }} placeholder="Key (base64), blank for a new random one" placeholderTextColor={t.mute}
            autoCapitalize="none" autoCorrect={false} accessibilityLabel="Channel key" style={[v.input, { color: t.fg, borderColor: t.line }]} />
          <HudButton label="Random" onPress={() => setKey(randomKey())} />
        </View>
      ) : null}
      <View style={v.row}>
        <HudButton label="Add channel" primary disabled={busy || count >= MAX_CUSTOM} onPress={add} />
        <Text style={[v.meta, { color: t.mute }]}>{count}/{MAX_CUSTOM}</Text>
      </View>
      {err ? <Body bad small>{err}</Body> : null}
    </Panel>
  );
}

const v = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, alignItems: 'center' },
  meter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chip: { borderWidth: 1, paddingHorizontal: 7, paddingVertical: 4 },
  chipText: { fontFamily: MONO_MED, fontSize: 12 },
  net: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1.2, marginTop: 4 },
  chan: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5 },
  chanName: { fontFamily: MONO_MED, fontSize: 13, flex: 1 },
  label: { fontFamily: MONO, fontSize: 11, letterSpacing: 1 },
  meta: { fontFamily: MONO, fontSize: 11 },
  input: { flex: 1, minWidth: 110, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, fontFamily: MONO, fontSize: 13 },
  msg: { borderWidth: 1, borderLeftWidth: 3, paddingHorizontal: 8, paddingVertical: 5, gap: 2, maxWidth: '88%', alignSelf: 'flex-start' },
  mine: { alignSelf: 'flex-end', backgroundColor: 'rgba(200,255,46,0.07)' },
  msgHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  from: { fontFamily: MONO_MED, fontSize: 12, flexShrink: 1 },
  text: { fontFamily: MONO, fontSize: 13, lineHeight: 18 },
  key: { fontFamily: MONO, fontSize: 12, borderWidth: 1, padding: 6 },
});
