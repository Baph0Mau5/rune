// Rune's home screen (menu A from the 2026-12-09 mock-ups): the seven sections as a big list on
// the left over the regraded Baph0Mau5 art, START DRIVE under it, and a glass strip with every
// board in the rig beside the button. Every value shown is real or a dash.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MONO, MONO_MED, SANS_BOLD, useTheme } from './ui';
import type { BoardLive, LinkState } from './boards/types';
import type { RunsState } from './devices/runs';
import { getPrivacy, HIDDEN } from './privacy';

export type HomeSection = { id: string; tab: string; line: string };

/** A short tag beside a section: what is waiting there, if anything. */
export type HomeTag = { text: string; tone: 'lime' | 'violet' | 'alert' };

type Props = {
  sections: HomeSection[];
  sel: number;
  onSel: (i: number) => void;
  onOpen: (id: string) => void;
  onStart: () => void;
  tags: Partial<Record<string, HomeTag>>;
  link: LinkState;
  runs: RunsState;
  driving: boolean;
  onReplay: () => void;
};

export function Home({ sections, sel, onSel, onOpen, onStart, tags, link, runs, driving, onReplay }: Props) {
  const t = useTheme();
  const boards = Object.values(link.boards);
  const up = boards.filter((b) => b.status === 'connected');
  const last = runs.past.reduce<RunsState['past'][number] | null>((a, r) => (!a || r.started > a.started ? r : a), null);
  const lastLine = last ? (() => {
    const ds = Object.values(last.devices);
    const sum = (k: 'wifi' | 'ble') => ds.reduce((a, d) => a + d[k], 0).toLocaleString();
    const day = new Date(last.started).toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `Last drive ${day} · ${sum('wifi')} APs · ${sum('ble')} BLE`;
  })() : 'No drives yet';
  const tone = (x: HomeTag['tone']) => (x === 'lime' ? { bg: t.acc, fg: t.ink, border: t.acc }
    : x === 'alert' ? { bg: t.alert, fg: t.tones.alert.ink, border: t.alert } : { bg: 'transparent', fg: t.violet2, border: t.idBorder });

  return (
    <View style={s.fill}>
      {/* corner ticks */}
      <View style={[s.tick, { left: 12, top: 12, borderLeftWidth: 1, borderTopWidth: 1 }]} />
      <View style={[s.tick, { right: 12, top: 12, borderRightWidth: 1, borderTopWidth: 1 }]} />
      <View style={[s.tick, { left: 12, bottom: 12, borderLeftWidth: 1, borderBottomWidth: 1 }]} />
      <View style={[s.tick, { right: 12, bottom: 12, borderRightWidth: 1, borderBottomWidth: 1 }]} />

      <View style={s.nav} accessibilityRole="menu">
        <Text style={[s.label, { color: t.mute, marginLeft: 14, marginBottom: 6 }]}>SECTIONS {sections.length}</Text>
        {sections.map((sec, i) => {
          const active = i === sel;
          const tag = tags[sec.id];
          return (
            <View key={sec.id}>
              <Pressable onPress={() => onOpen(sec.id)} onHoverIn={() => onSel(i)} onFocus={() => onSel(i)}
                accessibilityRole="menuitem" accessibilityState={{ selected: active }} accessibilityLabel={sec.tab}>
                {({ hovered }: any) => (
                  <View style={[s.item, { backgroundColor: active ? t.fg : hovered ? t.hover : 'transparent' }]}>
                    <View style={[s.pip, active ? { backgroundColor: '#000' } : { borderWidth: 1, borderColor: '#6A6A75' }]} />
                    <Text style={[s.itemText, { color: active ? '#000' : t.fg }]} numberOfLines={1}>{sec.tab.toUpperCase()}</Text>
                    <View style={s.fill} />
                    {tag ? <Text style={[s.tag, { backgroundColor: tone(tag.tone).bg, color: tone(tag.tone).fg, borderColor: tone(tag.tone).border }]}>{tag.text}</Text> : null}
                  </View>
                )}
              </Pressable>
              {active ? <Text style={[s.sub, { color: t.sub }]} numberOfLines={2}>{sec.line}</Text> : null}
            </View>
          );
        })}
      </View>

      <View style={s.bottom}>
        <View style={{ width: 250, gap: 6 }}>
          <Pressable onPress={onStart} accessibilityRole="button" accessibilityLabel={driving ? 'Open the live drive' : 'Start drive'}>
            {({ hovered, pressed }: any) => (
              <View style={[s.start, { backgroundColor: pressed ? 'transparent' : hovered ? t.accHover : t.acc, borderColor: t.acc }]}>
                <View style={[s.sq, { backgroundColor: pressed ? t.acc : t.ink }]} />
                <Text style={[s.startText, { color: pressed ? t.acc : t.ink }]}>{driving ? 'LIVE DRIVE' : 'START DRIVE'}</Text>
              </View>
            )}
          </Pressable>
          <Text style={[s.small, { color: t.sub, textAlign: 'center' }]}>all radios · map · every board</Text>
        </View>
        <View style={{ flex: 1, gap: 6, minWidth: 0 }}>
          <View style={[s.strip, { borderColor: t.line2, backgroundColor: 'rgba(10,10,12,0.72)' }]}>
            <View style={s.stripHead}>
              <View style={[s.sq6, { backgroundColor: up.length ? t.acc : t.mute }]} />
              <Text style={[s.label, { color: up.length ? t.acc : t.mute }]} numberOfLines={1}>RIG {up.length}/{boards.length}</Text>
            </View>
            <View style={[s.vrule, { backgroundColor: t.line2 }]} />
            {boards.length ? boards.slice(0, 5).map((b) => <BoardCell key={b.address} b={b} />)
              : <Text style={[s.small, { color: t.mute }]} numberOfLines={1}>No boards yet. War Rig › Rune Link pairs them.</Text>}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <Text style={[s.small, { color: t.sub, flexShrink: 1 }]} numberOfLines={1}>{lastLine}</Text>
            {last ? (
              <Pressable onPress={onReplay} accessibilityRole="button" accessibilityLabel="Replay the last war drive breakdown">
                {({ hovered }: any) => <Text style={[s.small, { color: hovered ? t.fg : t.acc }]} numberOfLines={1}>R ▸ REPLAY BREAKDOWN</Text>}
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

function BoardCell({ b }: { b: BoardLive }) {
  const t = useTheme();
  const on = b.status === 'connected';
  const manager = b.kind === 'biscuit' && b.bnodes?.role === 'manager';
  const [mark, word, color] = !on ? ['◌', b.status === 'off' ? 'OFFLINE' : b.status.toUpperCase(), t.mute]
    : manager ? ['◆', 'MANAGER', t.violet2]
    : [b.run ? '●' : '○', b.run ? 'SCANNING' : 'READY', b.run ? t.acc : t.sub];
  return (
    <View style={{ gap: 3, minWidth: 0, flexShrink: 1 }}>
      <Text style={[s.small, { color: t.sub }]} numberOfLines={1}>{getPrivacy() ? HIDDEN : b.name}</Text>
      <Text style={[s.small, { color }]} numberOfLines={1}>{mark} {word}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  tick: { position: 'absolute', width: 10, height: 10, borderColor: '#4A4A55' },
  nav: { position: 'absolute', left: 32, top: 28, width: 250, gap: 2 },
  label: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 40, paddingHorizontal: 14 },
  pip: { width: 6, height: 6 },
  itemText: { fontFamily: SANS_BOLD, fontSize: 22, letterSpacing: 1 },
  tag: { fontFamily: MONO_MED, fontSize: 9, paddingHorizontal: 5, paddingVertical: 1, borderWidth: 1, overflow: 'hidden' },
  sub: { fontFamily: MONO, fontSize: 10, lineHeight: 14, paddingLeft: 32, paddingRight: 14, paddingTop: 2, paddingBottom: 6 },
  bottom: { position: 'absolute', left: 32, right: 32, bottom: 14, flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  start: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderWidth: 1 },
  sq: { width: 8, height: 8 },
  sq6: { width: 6, height: 6 },
  startText: { fontFamily: SANS_BOLD, fontSize: 15, letterSpacing: 2 },
  strip: { height: 44, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 14, overflow: 'hidden' },
  stripHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  vrule: { width: 1, alignSelf: 'stretch', marginVertical: 8 },
  small: { fontFamily: MONO, fontSize: 10 },
});
