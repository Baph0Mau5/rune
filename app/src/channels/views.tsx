// War Rig > Channels: which Wi-Fi channels each connected board hops (split so boards don't all
// listen to the same ones), and each LoRa board's region and preset.
import { isScopeBoard } from '../boards/scope';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Col, Heading, HudButton, Leader, Panel, Screen, Tag } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { sendTo } from '../boards/link';
import { useLink } from '../boards/views';
import type { BoardLive } from '../boards/types';
import { BoardCard, useBoardLora } from '../lora/views';
import { loraBoards } from '../lora/boards';
import { autoPlan, chansText, parseChans, Plan, sameList } from './plan';

// Hand-set lists, by board ID (survive reconnects and address changes): localStorage rune.channels.manual.
const KEY = 'rune.channels.manual';
const loadManual = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const saveManual = (m: Record<string, string>) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* private mode */ } };

/** Boards that scan Wi-Fi themselves (not Biscuits, Dragon detectors, or LoRa-only boards). */
function wifiBoards(boards: BoardLive[]) {
  return boards.filter((b) => b.status === 'connected' && b.info && !isScopeBoard(b) && (b.kind === 'sigil' || b.kind === 'usb' || b.kind === 'flipper')
    && b.info.wardrive !== false && !/heltec/i.test(b.info.board));
}
const inCluster = (b: BoardLive) => { const r = b.cluster?.role ?? b.info?.role; return r === 'core' || r === 'node'; };

export function ChannelsView() {
  const t = useTheme();
  const link = useLink();
  const lora = useBoardLora();
  const [manual, setManual] = useState(loadManual);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<number | null>(null);

  const all = wifiBoards(Object.values(link.boards));
  const solo = all.filter((b) => !inCluster(b));
  const clustered = all.filter(inCluster);
  const ids = solo.map((b) => b.address).join(',');

  // Ask every board what it hops now (boards older than sigil-sense 1.0 don't answer).
  useEffect(() => { for (const b of solo) sendTo(b.address, 'chans'); }, [ids]);

  // The plan: hand-set boards keep their list; the rest share what is left by the weighted split.
  const plan: Plan = useMemo(() => {
    const auto = solo.filter((b) => !manual[b.info!.id]);
    const out: Plan = {};
    for (const b of solo) if (manual[b.info!.id]) { const p = parseChans(manual[b.info!.id], !!b.info!['5g']); if (Array.isArray(p)) out[b.address] = p; }
    // One board on its own: its band's own table (1/6/11 twice per pass) beats any list.
    if (auto.length > 1) Object.assign(out, autoPlan(auto.map((b) => ({ address: b.address, five: !!b.info!['5g'] }))));
    return out;
  }, [ids, JSON.stringify(manual)]);

  const want = (b: BoardLive) => plan[b.address] ?? null;          // null = auto
  const matches = (b: BoardLive) => { const w = want(b); return w ? b.chans?.mode === 'manual' && sameList(b.chans.chans, w) : b.chans?.mode === 'auto'; };
  const behind = solo.filter((b) => b.chans && !matches(b));

  const apply = () => { for (const b of solo) { const w = want(b); sendTo(b.address, w ? `chans ${w.join(',')}` : 'chans auto'); } setSent(Date.now()); };
  const resetAll = () => { setManual({}); saveManual({}); for (const b of solo) sendTo(b.address, 'chans auto'); setSent(Date.now()); };
  const setHand = (b: BoardLive) => {
    const s = draft[b.address] ?? '';
    const p = parseChans(s, !!b.info!['5g']);
    if (!Array.isArray(p)) { setErrs({ ...errs, [b.address]: p }); return; }
    setErrs({ ...errs, [b.address]: '' });
    const m = { ...manual, [b.info!.id]: p.join(',') }; setManual(m); saveManual(m);
    sendTo(b.address, `chans ${p.join(',')}`);
  };
  const clearHand = (b: BoardLive) => { const m = { ...manual }; delete m[b.info!.id]; setManual(m); saveManual(m); };

  const loraList = loraBoards(lora);
  return (
    <Screen>
      <Col flex={3}>
        <Panel style={{ gap: 8 }}>
          <Heading>{`WI-FI CHANNELS · ${solo.length} BOARD${solo.length === 1 ? '' : 'S'}`}</Heading>
          <Body small>Each connected board hops its own share of the channels, so together they cover all of them instead of all listening to 1, 6 and 11. Channels 1, 6 and 11 count triple and 5 GHz double. Boards that only do 2.4 GHz take the 2.4 GHz channels, so dual-band boards end up mostly on 5 GHz. The list is saved on each board.</Body>
          {solo.length === 0 ? <Body mute>No Wi-Fi board connected. Connect boards on War Rig &gt; Rune Link.</Body> : null}
          {solo.length === 1 ? <Body mute small>With one board it hops its band's own table (1, 6 and 11 twice per pass), unless you set a list by hand.</Body> : null}
          <View style={v.row}>
            <HudButton primary label={behind.length ? `Apply the plan (${behind.length} to change)` : 'Apply the plan'} disabled={!solo.length} onPress={apply} />
            <HudButton label="All back to auto" disabled={!solo.length} onPress={resetAll} />
            {sent && Date.now() - sent < 8000 ? <Body mute small>Sent.</Body> : null}
          </View>
          {solo.map((b) => {
            const w = want(b), hand = !!manual[b.info!.id], ok = matches(b);
            const old = !b.chans && (!b.connectedAt || Date.now() - b.connectedAt > 8000);
            return (
              <View key={b.address} style={[v.card, { borderColor: ok ? t.acc : t.line }]}>
                <View style={v.head}>
                  <Text style={[v.title, { color: t.fg }]} numberOfLines={1}>{b.name}</Text>
                  <Tag>{b.info!['5g'] ? '2.4 + 5 GHz' : '2.4 GHz'}</Tag>
                  {hand ? <Tag kind="pink">BY HAND</Tag> : null}
                  <View style={{ flex: 1 }} />
                  {b.chans ? <Tag kind={ok ? 'lime' : 'plain'}>{ok ? 'ON PLAN' : 'NOT APPLIED'}</Tag> : null}
                </View>
                <Leader label="Plan" value={w ? chansText(w) : `auto (${b.info!.band === 'dual' ? '2.4 + 5 GHz' : b.info!.band === '5g' ? '5 GHz' : '2.4 GHz'} table)`} />
                <Leader label="Hopping now" value={b.chans ? (b.chans.mode === 'manual' ? chansText(b.chans.chans) : 'auto') : old ? 'no answer' : '…'} />
                {old ? <Body bad small>No answer to "chans": its firmware is older than sigil-sense 1.0. Update it on War Rig &gt; Rune Link to set its channels.</Body> : null}
                <View style={v.row}>
                  <TextInput value={draft[b.address] ?? ''} onChangeText={(s) => setDraft({ ...draft, [b.address]: s })} placeholder={b.info!['5g'] ? 'By hand: 1, 6, 11, 36, 149' : 'By hand: 1, 6, 11'}
                    placeholderTextColor={t.mute} style={[v.input, { color: t.fg, borderColor: t.line }]} onSubmitEditing={() => setHand(b)} />
                  <HudButton label="Set" onPress={() => setHand(b)} />
                  {hand ? <HudButton label="Back to the plan" onPress={() => clearHand(b)} /> : null}
                </View>
                {errs[b.address] ? <Body bad small>{errs[b.address]}</Body> : null}
              </View>
            );
          })}
          {clustered.length ? <>
            <Heading>IN A CLUSTER</Heading>
            {clustered.map((b) => <Leader key={b.address} label={b.name} value={(b.cluster?.role ?? b.info?.role) === 'core' ? `core: parks on its home channel and gives its nodes the rest` : 'node: its core picks its channels'} />)}
            <Body mute small>A cluster core splits channels between its own nodes, so these boards are left out of the plan.</Body>
          </> : null}
        </Panel>
      </Col>
      <Col flex={2}>
        <Panel style={{ gap: 8 }}>
          <Heading>{`LORA · ${loraList.length} BOARD${loraList.length === 1 ? '' : 'S'}`}</Heading>
          <Leader label="Region" value="US915" />
          <Body mute small>The board firmware only has the US915 band plan (Meshtastic and MeshCore US presets, LoRaWAN sub-band 2). Other regions need a firmware change.</Body>
          {loraList.length === 0 ? <Body mute>No LoRa board connected.</Body> : null}
          {loraList.map((st) => <BoardCard key={st.address} st={st} />)}
        </Panel>
      </Col>
    </Screen>
  );
}

const v = StyleSheet.create({
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 12, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: MONO_MED, fontSize: 16, letterSpacing: 0.6, flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  input: { fontFamily: MONO, fontSize: 13, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6, minWidth: 220, flexGrow: 1 },
});
