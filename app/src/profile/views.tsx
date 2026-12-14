// Profile tab (the vault's Rune/Profile): your name, level and XP, what earned it, each site's own
// stats, and the board art your level unlocks.
import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Heading, HudButton, Leader, Panel, Screen, Tag, Title } from '../hudkit';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { MONO, MONO_MED, PIXEL, SANS_BOLD, useTheme } from '../ui';
import { HIDDEN, usePrivacy } from '../privacy';
import { BOARD_IDS, knownBoardIds, prettyBoard } from '../boards/names';
import { BoardArt, equippedTier } from './art';
import {
  currentLevel, equip, loadProfile, loadSites, openArtFolder, profileBridge, refreshStats, reloadArt, setUsername, useProfile,
} from './store';
import type { CharacterCard } from './store';
import { MAX_LEVEL, TIERS, XP, Level, nextUnlock, specialName, stepXp, tiersFor, totalXp, unlocked, xpLines } from './xp';
import { logDir } from '../logroot';

const n = (x: number) => Math.round(x).toLocaleString();
const SITE_NAMES: Record<string, string> = { wigle: 'WiGLE', wdgwars: 'WDGWars', wardrift: 'WarDrift', dronemapper: 'DroneMapper (by Ekomsaviour)' };

function useLoaded() {
  const p = useProfile();
  useEffect(() => { loadProfile(); }, []);
  return p;
}
function DesktopOnly() {
  return <Screen><Panel><Heading>PROFILE</Heading><Body>Your profile is kept by the desktop app: open Rune on this computer.</Body></Panel></Screen>;
}

/** The level badge and progress bar. */
function LevelBar({ L, big }: { L: Level; big?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
        <Text style={[v.level, { color: t.acc, fontSize: big ? 44 : 28 }]}>{`LVL ${L.level}`}</Text>
        <Text style={[v.small, { color: t.mute, paddingBottom: big ? 8 : 4 }]}>{L.max ? `${n(L.xp)} XP · top level` : `${n(L.into)} / ${n(L.need)} XP to level ${L.level + 1}`}</Text>
      </View>
      <View style={[v.track, { borderColor: t.acc }]} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(L.frac * 100) }}>
        <View style={{ width: `${Math.round(L.frac * 100)}%`, height: '100%', backgroundColor: t.acc }} />
      </View>
    </View>
  );
}

function NameEditor() {
  const t = useTheme();
  const p = useProfile();
  const priv = usePrivacy();
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(p.username);
  useEffect(() => { setName(p.username); }, [p.username]);
  if (!edit) return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <Text style={[v.name, { color: p.username ? t.fg : t.mute }]}>{p.username ? (priv ? HIDDEN : p.username) : 'No username yet'}</Text>
      <HudButton label={p.username ? 'Change' : 'Pick a username'} primary={!p.username} onPress={() => setEdit(true)} />
    </View>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <TextInput value={name} onChangeText={setName} maxLength={32} autoFocus placeholder="Your username" placeholderTextColor={t.mute}
        autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => { setUsername(name).then(() => setEdit(false)); }}
        style={[v.input, { color: t.fg, borderColor: t.acc }]} />
      <HudButton primary label="Save" onPress={() => { setUsername(name).then(() => setEdit(false)); }} />
      <HudButton label="Cancel" onPress={() => { setName(p.username); setEdit(false); }} />
    </View>
  );
}

// ---------- Profile > Overview ----------
export function ProfileOverview() {
  const p = useLoaded();
  const t = useTheme();
  if (!profileBridge()) return <DesktopOnly />;
  const L = currentLevel(p);
  const yours = knownBoardIds();
  const show = yours[0] ?? 'awok-dual-c5-touch';
  const nx = L ? nextUnlock(L.level, show) : null;
  return (
    <Screen>
      <Panel flex={1.4} style={{ gap: 12 }}>
        <Heading>PROFILE</Heading>
        <NameEditor />
        {L ? <LevelBar L={L} big /> : <Body mute small>{p.counting ? 'Counting everything you have logged…' : p.statsError || '—'}</Body>}
        {p.stats ? (
          <View style={{ gap: 3 }}>
            <Leader label="Wi-Fi networks (with GPS)" value={n(p.stats.wifi)} />
            <Leader label="Bluetooth devices (with GPS)" value={n(p.stats.ble)} />
            <Leader label="Aircraft" value={n(p.stats.aircraft)} />
            <Leader label="Distance driven" value={`${p.stats.km.toLocaleString()} km`} />
            <Leader label="Avicide cameras confirmed" value={n(p.stats.avicide.confirmed)} />
            <Leader label="Avicide false flags checked" value={n(p.stats.avicide.flagged)} />
          </View>
        ) : null}
        <Body mute small>Everything you have ever logged counts once: your boards' logs (the master log), Rune's own drives, aircraft, uploads and Avicide. See Stats for the breakdown, and Levels for how XP works.</Body>
      </Panel>
      <Panel style={{ gap: 10 }}>
        <Heading>{nx ? 'NEXT UNLOCK' : 'ALL UNLOCKED'}</Heading>
        {L && nx ? (
          <>
            <BoardArt board={show} tier={nx.id} width={220} special={specialName(show)} />
            <Text style={[v.title, { color: t.fg }]}>{nx.id === 'special' ? specialName(show) : nx.label}</Text>
            <Body small>{`At level ${nx.level}: ${nx.text}`}</Body>
            <Body mute small>{`${n(Math.max(0, xpNeeded(L, nx.level)))} XP to go. One Avicide camera confirmed with a photo is ${n(XP.camera)} XP.`}</Body>
          </>
        ) : L ? (
          <>
            <BoardArt board={show} tier={equippedTier(show)} width={220} special={specialName(show)} />
            <Body small>Every finish is yours. Pick one per board in Unlocks.</Body>
          </>
        ) : null}
      </Panel>
    </Screen>
  );
}
function xpNeeded(L: Level, target: number) {
  let need = L.need - L.into;
  for (let i = L.level + 1; i < target; i++) need += stepXp(i);
  return need;
}

// ---------- Profile > Stats ----------
export function ProfileStats() {
  const p = useLoaded();
  const t = useTheme();
  const priv = usePrivacy();
  useEffect(() => { loadSites(); }, []);
  if (!profileBridge()) return <DesktopOnly />;
  const lines = p.stats ? xpLines(p.stats) : [];
  return (
    <Screen>
      <Panel flex={1.2} style={{ gap: 8 }}>
        <Heading>RUNE'S COUNT</Heading>
        <Body mute small>Each thing counted once, however many times it was heard. Only Wi-Fi and Bluetooth with a GPS position count.</Body>
        {p.stats ? (
          <>
            <View style={[v.row, v.headRow]}>
              <Text style={[v.cell, v.wide, { color: t.mute }]}>WHAT</Text><Text style={[v.cell, { color: t.mute }]}>COUNT</Text>
              <Text style={[v.cell, { color: t.mute }]}>XP EACH</Text><Text style={[v.cell, { color: t.mute }]}>XP</Text>
            </View>
            {lines.map((l) => (
              <View key={l.id} style={v.row}>
                <Text style={[v.cell, v.wide, { color: l.id === 'camera' || l.id === 'falseFlag' ? t.acc2 : t.fg }]}>{l.label}</Text>
                <Text style={[v.cell, { color: t.fg }]}>{`${l.unit === 'km' ? l.count.toLocaleString() : n(l.count)}${l.unit ? ` ${l.unit}` : ''}`}</Text>
                <Text style={[v.cell, { color: t.mute }]}>{n(l.each)}</Text>
                <Text style={[v.cell, { color: t.acc }]}>{n(l.xp)}</Text>
              </View>
            ))}
            <View style={[v.row, { borderTopWidth: 1, borderColor: t.line, paddingTop: 4 }]}>
              <Text style={[v.cell, v.wide, { color: t.fg }]}>Total</Text><Text style={v.cell} /><Text style={v.cell} />
              <Text style={[v.cell, { color: t.acc }]}>{n(totalXp(p.stats))}</Text>
            </View>
            <Leader label="Uploads by site" value={Object.entries(p.stats.uploads).map(([k, c]) => `${SITE_NAMES[k] ?? k} ${n(c)}`).join(' · ') || 'none yet'} />
            <Body mute small>{`Sources: ${p.stats.sources?.masterLog ? (priv ? 'the master log' : p.stats.sources.masterLog) : 'no master log found'} · ${p.stats.sources?.runs ?? 0} Rune drive${p.stats.sources?.runs === 1 ? '' : 's'}.`}</Body>
          </>
        ) : <Body mute small>{p.counting ? 'Counting…' : p.statsError || '—'}</Body>}
        <View style={{ flexDirection: 'row' }}><HudButton label={p.counting ? 'Counting…' : 'Count again'} disabled={p.counting} onPress={refreshStats} /></View>
      </Panel>
      <Panel style={{ gap: 10 }}>
        <Heading>EACH SITE</Heading>
        {!p.sites ? <Body mute small>{p.sitesLoading ? 'Asking each site…' : '—'}</Body> : Object.entries(p.sites).map(([id, s]) => (
          <View key={id} style={[v.card, { borderColor: s.ok ? t.acc : t.line }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[v.title, { color: t.fg }]}>{SITE_NAMES[id] ?? id}</Text>
              {s.user && !s.card ? <Tag kind="lime">{priv ? HIDDEN : s.user}</Tag> : null}
            </View>
            {s.ok && s.card ? <Character c={s.card} hide={priv} /> : s.ok && s.fields ? Object.entries(s.fields).slice(0, 12).map(([k, x]) => <Leader key={k} label={k} value={typeof x === 'number' ? n(x) : String(x)} />)
              : <Body mute small>{s.text}</Body>}
          </View>
        ))}
        <View style={{ flexDirection: 'row' }}><HudButton label={p.sitesLoading ? 'Asking…' : 'Ask again'} disabled={p.sitesLoading} onPress={() => loadSites(true)} /></View>
      </Panel>
    </Screen>
  );
}

// WarDrift's character, as its own app shows it: the sprite, name, level and class, and the four
// fight stats. The sprite comes from WarDrift through Rune's desktop side (already a data: URL).
function Character({ c, hide }: { c: CharacterCard; hide: boolean }) {
  const t = useTheme();
  const stats: [string, number | undefined][] = [['HP', c.hp], ['ATK', c.attack], ['ARM', c.armor], ['SPD', c.speed]];
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <View style={[v.sprite, { borderColor: c.color || t.line2 }]}>
        {c.sprite ? <Image source={{ uri: c.sprite }} resizeMode="contain" style={[{ width: 74, height: 74 }, { imageRendering: 'pixelated' } as any]} accessibilityLabel={`${c.className || 'WarDrift'} character`} />
          : <Text style={{ fontFamily: PIXEL, fontSize: 22, color: t.mute }}>?</Text>}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ fontFamily: SANS_BOLD, fontSize: 18, color: t.fg }} numberOfLines={1}>{hide ? HIDDEN : c.name}</Text>
        <Text style={[v.label, { color: t.sub }]} numberOfLines={1}>{[c.level != null ? `LEVEL ${c.level}` : null, c.className?.toUpperCase(), c.faction?.toUpperCase()].filter(Boolean).join(' · ')}</Text>
        <View style={{ flexDirection: 'row', gap: 14, marginTop: 2 }}>
          {stats.map(([k, x]) => (
            <View key={k} style={{ gap: 1 }}>
              <Text style={{ fontFamily: PIXEL, fontSize: 16, color: t.acc }}>{x != null ? n(x) : '—'}</Text>
              <Text style={[v.label, { color: t.mute }]}>{k}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

// ---------- Profile > Levels ----------
// Redesign (2026-12-09 mock-up): how XP is earned as a list, Avicide first and marked MOST XP; the
// level as a violet card with a 20-segment bar, and the board finishes as a track below it.
type Source = { id: string; label: string; text: string; xp: number; icon: IconId };
const SOURCES: Source[] = [
  { id: 'camera', label: 'Avicide: confirm a camera', text: 'Photograph a suspected Flock or ALPR camera.', xp: XP.camera, icon: 'camera' },
  { id: 'falseFlag', label: 'Avicide: false flag', text: 'Check one and find nothing there.', xp: XP.falseFlag, icon: 'flag' },
  { id: 'wifi', label: 'A new Wi-Fi network', text: 'With a GPS position.', xp: XP.wifi, icon: 'wifi' },
  { id: 'km', label: 'Each km driven', text: "From Rune's own drives and your boards' logs.", xp: XP.km, icon: 'road' },
  { id: 'aircraft', label: 'A new aircraft', text: 'Heard on 1090 MHz.', xp: XP.aircraft, icon: 'star' },
  { id: 'upload', label: 'An upload accepted', text: 'WiGLE, WDGWars, WarDrift or your own endpoint.', xp: XP.upload, icon: 'up' },
  { id: 'ble', label: 'A new Bluetooth device', text: 'With a GPS position.', xp: XP.ble, icon: 'bt' },
];
type IconId = 'camera' | 'flag' | 'wifi' | 'road' | 'star' | 'up' | 'bt';
function SourceIcon({ id, color }: { id: IconId; color: string }) {
  const p = { fill: 'none', stroke: color, strokeWidth: 1.5 };
  return (
    <Svg width={14} height={14} viewBox="0 0 14 14">
      {id === 'camera' ? <><Rect x={1} y={4} width={12} height={8} {...p} /><Circle cx={7} cy={8} r={2.2} {...p} /><Path d="M4 4l1-2h4l1 2" {...p} /></> : null}
      {id === 'flag' ? <Path d="M3 1v12M3 2h8l-2 3 2 3H3" {...p} /> : null}
      {id === 'wifi' ? <Path d="M7 11.5h0M4.5 9a3.5 3.5 0 015 0M2 6.5a7 7 0 0110 0" {...p} strokeLinecap="square" /> : null}
      {id === 'road' ? <Path d="M1 7h12M7 1l4 6-4 6" {...p} /> : null}
      {id === 'star' ? <Path d="M7 1l1.5 4.5L13 7l-4.5 1.5L7 13l-1.5-4.5L1 7l4.5-1.5z" {...p} strokeWidth={1.3} /> : null}
      {id === 'up' ? <Path d="M7 13V1M3 5l4-4 4 4" {...p} /> : null}
      {id === 'bt' ? <Path d="M4 3.5l6 6-3 2.5V2l3 2.5-6 6" {...p} strokeWidth={1.3} /> : null}
    </Svg>
  );
}

export function ProfileLevels() {
  const p = useLoaded();
  const t = useTheme();
  if (!profileBridge()) return <DesktopOnly />;
  const L = currentLevel(p);
  const segs = 20;
  const filled = L ? Math.round(L.frac * segs) : 0;
  const next = L ? TIERS.find((x) => !unlocked(x, L.level)) : null;
  return (
    <Screen>
      <Panel flex={1.6} style={{ gap: 4 }}>
        <Title label="HOW TO EARN XP · EACH THING COUNTS ONCE">LEVELS</Title>
        <View style={{ gap: 4, marginTop: 8 }}>
          {SOURCES.map((src, i) => {
            const top = i === 0;
            return (
              <View key={src.id} style={[v.xpRow, { borderColor: top ? t.fg : t.line, backgroundColor: top ? '#15151A' : 'rgba(17,17,21,0.9)' }]}>
                <View style={[v.xpIcon, { borderColor: top ? t.acc : t.line2, backgroundColor: top ? t.acc : 'transparent' }]}><SourceIcon id={src.icon} color={top ? '#000' : t.fg} /></View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={[v.xpLabel, { color: t.fg }]} numberOfLines={1}>{src.label.toUpperCase()}</Text>
                    {top ? <Tag kind="lime">MOST XP</Tag> : null}
                  </View>
                  <Text style={[v.small, { color: t.sub }]} numberOfLines={1}>{src.text}</Text>
                </View>
                <Text style={[v.xpValue, { color: top ? t.acc : t.fg }]}>{n(src.xp)}</Text>
              </View>
            );
          })}
        </View>
        <Text style={[v.small, { color: t.mute, textAlign: 'right' }]}>XP EACH</Text>
        <Body mute small>{`Each network, device and aircraft counts once, the first time it is logged with a position. Avicide is worth the most: going out to check a camera is the hardest part.`}</Body>
      </Panel>
      <Panel tone="violet" style={{ gap: 8 }}>
        <Heading>{`YOUR LEVEL · MAX ${MAX_LEVEL}`}</Heading>
        {L ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <Text style={[v.lv, { color: t.fg }]}>{`LV ${L.level}`}</Text>
              <Text style={[v.small, { color: t.violet2 }]}>{L.max ? `${n(L.xp)} XP · top level` : `${n(L.into)} / ${n(L.need)} XP`}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 2 }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(L.frac * 100) }}>
              {Array.from({ length: segs }, (_, i) => <View key={i} style={{ flex: 1, height: 10, backgroundColor: i < filled ? t.violet : '#2A1F3D' }} />)}
            </View>
            <Body small>{L.max ? 'Every level is yours.' : `${n(L.need - L.into)} XP to level ${L.level + 1}. One camera confirmed is ${n(XP.camera)} XP.`}</Body>
          </>
        ) : <Body mute small>{p.counting ? 'Counting everything you have logged…' : p.statsError || 'Counting…'}</Body>}
        <View style={{ height: 1, backgroundColor: '#3A2A55', marginVertical: 4 }} />
        <Text style={[v.label, { color: t.violet2 }]}>BOARD FINISHES</Text>
        {TIERS.map((tier) => {
          const got = L ? unlocked(tier, L.level) : false;
          const isNext = next?.id === tier.id;
          const c = got ? t.acc : isNext ? t.violet2 : '#4A4A55';
          return (
            <View key={tier.id} style={v.tierRow}>
              <Text style={[v.tierLv, { color: got ? t.violet2 : isNext ? t.fg : t.mute }]}>{`L${tier.level}`}</Text>
              <View style={{ width: 10, height: 10, borderWidth: 1, borderColor: c, backgroundColor: got ? t.acc : 'transparent' }} />
              <Text style={[v.small, { flex: 1, color: got || isNext ? t.fg : t.mute }]} numberOfLines={1}>{tier.label}</Text>
              <Text style={[v.tierState, { color: got ? t.acc : isNext ? t.violet2 : t.mute }]}>{got ? 'UNLOCKED' : isNext ? 'NEXT' : 'LOCKED'}</Text>
            </View>
          );
        })}
      </Panel>
    </Screen>
  );
}

// ---------- Profile > Unlocks ----------
export function ProfileUnlocks() {
  const p = useLoaded();
  const t = useTheme();
  const yours = knownBoardIds();
  const boards = [...yours, ...BOARD_IDS.filter((b) => !yours.includes(b))];
  const [sel, setSel] = useState<string>(boards[0]);
  useEffect(() => { reloadArt(); }, []);
  if (!profileBridge()) return <DesktopOnly />;
  const L = currentLevel(p)?.level ?? 1;
  const eq = equippedTier(sel);
  return (
    <Screen>
      <Panel style={{ gap: 6 }}>
        <Heading>{`BOARDS · ${boards.length}`}</Heading>
        <Body mute small>Your boards first. Pick one to dress it.</Body>
        {boards.map((b) => (
          <Pressable key={b} onPress={() => setSel(b)} accessibilityRole="button" accessibilityState={{ selected: b === sel }}
            style={[v.boardRow, { borderColor: b === sel ? t.acc : 'transparent', backgroundColor: b === sel ? 'rgba(200,255,46,0.1)' : 'transparent' }]}>
            <BoardArt board={b} tier={equippedTier(b)} width={42} special={specialName(b)} />
            <Text style={[v.small, { color: b === sel ? t.fg : t.mute, flex: 1 }]}>{prettyBoard(b)}</Text>
            {yours.includes(b) ? <Tag kind="lime">YOURS</Tag> : null}
          </Pressable>
        ))}
      </Panel>
      <Panel flex={1.8} style={{ gap: 10 }}>
        <Heading>{prettyBoard(sel).toUpperCase()}</Heading>
        <Body small>{`Shown on its card in War Rig. You are level ${L}: equip any finish you have unlocked.`}</Body>
        <View style={v.grid}>
          {tiersFor(sel).map((tier) => {
            const open = unlocked(tier, L);
            const on = eq === tier.id;
            return (
              <View key={tier.id} style={[v.tierCard, { borderColor: on ? t.acc : t.line, opacity: open ? 1 : 0.55 }]}>
                <BoardArt board={sel} tier={tier.id} width={170} special={specialName(sel)} />
                <Text style={[v.title, { color: t.fg }]}>{tier.id === 'special' ? specialName(sel) : tier.label}</Text>
                {open ? <HudButton label={on ? 'Equipped' : 'Equip'} primary={on} disabled={on} onPress={() => equip(sel, tier.id)} />
                  : <Tag>{`LOCKED · LVL ${tier.level}`}</Tag>}
              </View>
            );
          })}
        </View>
        <Body mute small>{`Use your own photos: put them in ${logDir('board-art')}/${sel}/ named by look (${tiersFor(sel).map((x) => `${x.id}.png`).join(', ')}), square, on a transparent background if you can, up to 3 MB. They replace Rune's pictures.`}</Body>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HudButton label="Open the board-art folder" onPress={() => { openArtFolder(); }} />
          <HudButton label="Reload pictures" onPress={reloadArt} />
        </View>
      </Panel>
    </Screen>
  );
}

const v = StyleSheet.create({
  level: { fontFamily: MONO_MED, letterSpacing: 2 },
  small: { fontFamily: MONO, fontSize: 12 },
  name: { fontFamily: MONO_MED, fontSize: 22 },
  title: { fontFamily: MONO_MED, fontSize: 14 },
  sub: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1, marginTop: 4 },
  track: { height: 14, borderWidth: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  input: { fontFamily: MONO, fontSize: 16, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, minWidth: 220, backgroundColor: 'rgba(10,10,13,0.94)' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 2 },
  headRow: { borderBottomWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  cell: { fontFamily: MONO, fontSize: 12, width: 90, textAlign: 'right' },
  wide: { flex: 1, width: undefined, textAlign: 'left' },
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 10, gap: 4, backgroundColor: 'rgba(0,0,0,0.3)' },
  unlockRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, padding: 6, backgroundColor: 'rgba(0,0,0,0.3)' },
  boardRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, padding: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tierCard: { borderWidth: 1, padding: 8, gap: 6, alignItems: 'flex-start', backgroundColor: 'rgba(0,0,0,0.3)' },
  xpRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  xpIcon: { width: 26, height: 26, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  xpLabel: { fontFamily: SANS_BOLD, fontSize: 13, letterSpacing: 0.4, flexShrink: 1 },
  xpValue: { fontFamily: SANS_BOLD, fontSize: 17, minWidth: 56, textAlign: 'right' },
  lv: { fontFamily: PIXEL, fontSize: 30 },
  label: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2 },
  tierRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 3 },
  tierLv: { fontFamily: MONO_MED, fontSize: 10, width: 28 },
  sprite: { width: 76, height: 76, borderWidth: 1, backgroundColor: '#14202A', alignItems: 'center', justifyContent: 'center' },
  tierState: { fontFamily: MONO, fontSize: 9, letterSpacing: 1 },
});
