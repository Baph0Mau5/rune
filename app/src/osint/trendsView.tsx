// SIGINT > Trends: the patterns across past drives that are easy to miss (osint/trends.ts) at a
// glance: what moved with you, what moved together, access points that move, regulars, surveillance
// gear seen again, and strong new signals at your base. Tiles pick the section, the map shows it.
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, Cell, Col, Heading, HudButton, Panel, Screen } from '../hudkit';
import { MONO, MONO_BOLD, MONO_MED, useTheme } from '../ui';
import { OsintMap } from './map';
import { loadOsint, osintSupported, select } from './store';
import { Group, Item, trends, Trends } from './trends';
import { useOsint } from './views';
import { addWatch, removeWatch, watchKey } from '../alerts/store';
import { useAlerts } from '../alerts/views';
import { deviceName, mac } from '../privacy';

type Section = 'moving' | 'mine' | 'groups' | 'hotspots' | 'regulars' | 'surveil' | 'fresh';
const SECTIONS: { id: Section; tile: string; label: string; color: string; text: string }[] = [
  { id: 'moving', tile: 'MOVING', label: 'Moving with you', color: '#ff246e', text: 'Seen at several places km apart during one drive, so it was travelling with you: a tracker, a car beside you, or your own phone, earbuds or car. Mark your own as yours; anything left here that you do not recognise is worth a look, most of all if it shows up on more than one drive.' },
  { id: 'mine', tile: 'YOURS', label: 'Yours', color: '#C8FF2E', text: 'Devices you marked as yours. They stay out of "Moving with you". A new device that keeps company with these is worth noticing.' },
  { id: 'groups', tile: 'TOGETHER', label: 'Travel together', color: '#b18cff', text: 'Devices that moved with you in the same stretches of the same drives: one person\'s phone, watch and earbuds, or one car\'s kit. A group you do not know, seen on more than one drive, is worth a look.' },
  { id: 'hotspots', tile: 'HOTSPOTS', label: 'Moving hotspots', color: '#ffb020', text: 'The same access point heard at places far apart. Access points do not normally move, so these are cars, buses, dashcams and phone hotspots. One seen on several drives in different places has crossed your path more than once.' },
  { id: 'regulars', tile: 'REGULARS', label: 'Regulars', color: '#00e5ff', text: 'Heard on many drives, mostly away from your base: along the roads you drive most, or something that keeps turning up where you go.' },
  { id: 'surveil', tile: 'SURVEIL', label: 'Surveillance again', color: '#ff6a1a', text: 'Surveillance gear (SIGINT > Suspicious) heard on more than one drive.' },
  { id: 'fresh', tile: 'NEW AT BASE', label: 'New at your base', color: '#e6f03c', text: 'Strong signals heard for the first time on your latest drive past your base: a new neighbour\'s device, or a car parked close by.' },
];
const LAYERS = { heat: false, routes: true, wifi: true, ble: true, subghz: false, lora: false, adsb: false };
const MAX_ROWS = 150;
const NONE = new Set<string>();
// Stable empties: the map repaints every point whenever these change identity.
const NO_ROWS: (Item | Group)[] = [];
const NO_IDX: number[] = [];

// Devices marked as yours, kept on this computer.
const MINE_KEY = 'rune.trends.mine';
const loadMine = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(MINE_KEY) || '[]')); } catch { return new Set(); } };
const saveMine = (m: Set<string>) => { try { localStorage.setItem(MINE_KEY, JSON.stringify([...m])); } catch { /* full */ } };

const day = (t: number) => (t && Number.isFinite(t) ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '—');
const label = (x: Item) => (x.name ? deviceName(x.name) : '<no name>');
const ident = (x: Item) => (x.byName ? x.id : mac(x.id));

export function TrendsView() {
  const t = useTheme();
  const s = useOsint();
  const alerts = useAlerts();
  const [mine, setMine] = useState<Set<string>>(loadMine);
  const [tr, setTr] = useState<Trends | null>(null);
  const [busy, setBusy] = useState(false);
  const [sec, setSec] = useState<Section>('moving');
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => { if (!s.data && !s.loading) loadOsint(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // About a second on the uConsole: after a frame, so the page shows first.
  useEffect(() => {
    if (!s.data) return;
    setBusy(true);
    const h = setTimeout(() => { setTr(trends(s.data, NONE)); setBusy(false); }, 30);
    return () => clearTimeout(h);
  }, [s.data]);

  const lists = useMemo(() => {
    if (!tr) return null;
    return {
      moving: tr.moving.filter((x) => !mine.has(x.key)), mine: tr.moving.filter((x) => mine.has(x.key)),
      groups: tr.groups, hotspots: tr.hotspots, regulars: tr.regulars, surveil: tr.surveil, fresh: tr.fresh,
    } as Record<Section, (Item | Group)[]>;
  }, [tr, mine]);
  const list = lists?.[sec] ?? NO_ROWS;
  const picked = list.find((x) => x.key === pick) ?? null;
  const matches = useMemo(() => list.slice(0, MAX_ROWS).flatMap((x) => x.idx).slice(0, 20000), [list]);
  const sightings = picked ? picked.idx : NO_IDX;
  const toggleMine = (keys: string[], on: boolean) => { const m = new Set(mine); for (const k of keys) if (on) m.add(k); else m.delete(k); saveMine(m); setMine(m); };
  const info = SECTIONS.find((x) => x.id === sec)!;

  if (!osintSupported()) return <Panel><Heading>TRENDS</Heading><Body>This reads the master log on this computer: it works in the desktop app.</Body></Panel>;
  return (
    <Screen>
      <Cell flex={2.2}>
        <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
          <View style={v.tiles}>
            {SECTIONS.map((x) => {
              const c = lists ? lists[x.id].length : null, on = sec === x.id;
              return (
                <Pressable key={x.id} onPress={() => { setSec(x.id); setPick(null); select(null); }} accessibilityRole="tab" accessibilityLabel={x.label} accessibilityState={{ selected: on }}
                  style={[v.tile, { borderColor: on ? x.color : 'rgba(255,255,255,0.1)', backgroundColor: on ? 'rgba(10,10,13,0.96)' : 'rgba(10,10,13,0.7)' }]}>
                  <Text style={[v.tileNum, { color: c ? x.color : t.mute }]}>{c == null ? '…' : c.toLocaleString()}</Text>
                  <Text style={[v.tileLabel, { color: on ? t.fg : t.mute }]} numberOfLines={1}>{x.tile}</Text>
                </Pressable>
              );
            })}
          </View>
          {s.loading && !s.data ? <Body small>Reading the master log and the other wardrive logs…</Body>
            : busy && !tr ? <Body small>Looking for patterns across every drive…</Body>
            : tr ? <Body mute small>{tr.drives} drives looked at. A drive is a run of logging with no break over 45 min; a place is about 500 m across.</Body> : null}
          <OsintMap data={s.data} layers={LAYERS} matches={matches} selected={s.selected} sightings={sightings} onSelect={select} />
        </View>
      </Cell>
      <Col>
        <Panel flex={3} style={{ gap: 6 }}>
          <Heading>{`${info.label.toUpperCase()} · ${list.length.toLocaleString()}`}</Heading>
          <Body mute small>{info.text}</Body>
          {!tr ? null : list.length === 0 ? <Body mute>Nothing here.</Body> : list.slice(0, MAX_ROWS).map((x) => {
            const sel = x.key === pick;
            const g = 'items' in x ? (x as Group) : null;
            const it = g ? null : (x as Item);
            return (
              <Pressable key={x.key} onPress={() => { setPick(sel ? null : x.key); select(sel ? null : x.best); }} accessibilityRole="button">
                {({ hovered }: any) => (
                  <View style={[v.row, { borderColor: sel ? '#ffe000' : hovered ? t.acc : 'rgba(255,255,255,0.08)' }]}>
                    <Text style={[v.line, { color: t.fg }]} numberOfLines={1}>
                      <Text style={{ color: info.color }}>{g ? `${g.items.length} DEVICES ` : it!.kind === 'wifi' ? 'WI-FI ' : 'BT '}</Text>
                      {g ? g.items.slice(0, 4).map(label).join(', ') + (g.items.length > 4 ? ', …' : '') : label(it!)}
                      {it && alerts.list.some((w) => w.key === watchKey(it.kind, it.id)) ? '  ⚑' : ''}
                    </Text>
                    <Text style={[v.line, { color: t.mute }]} numberOfLines={2}>{x.why}{it ? ` · ${ident(it)}` : ''} · last {day(x.last)}</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
          {list.length > MAX_ROWS ? <Body mute small>Showing the first {MAX_ROWS} of {list.length.toLocaleString()}.</Body> : null}
        </Panel>
        <Panel flex={2} style={{ gap: 6 }}>
          <Heading>DETAIL</Heading>
          {!picked ? <Body mute small>Pick one from the list: every sighting of it gets a yellow ring on the map.</Body> : 'items' in picked ? (
            <GroupDetail g={picked as Group} mine={mine} toggleMine={toggleMine} />
          ) : (
            <ItemDetail x={picked as Item} mine={mine} toggleMine={toggleMine} watched={alerts.list.some((w) => w.key === watchKey((picked as Item).kind, (picked as Item).id))} />
          )}
        </Panel>
      </Col>
    </Screen>
  );
}

function ItemDetail({ x, mine, toggleMine, watched }: { x: Item; mine: Set<string>; toggleMine: (k: string[], on: boolean) => void; watched: boolean }) {
  const t = useTheme();
  const yours = mine.has(x.key);
  return (
    <View style={{ gap: 6 }}>
      <Text style={[v.big, { color: t.fg }]} numberOfLines={2}>{label(x)}</Text>
      <Text style={[v.line, { color: t.mute }]}>{x.kind === 'wifi' ? 'Wi-Fi' : 'Bluetooth'} · {ident(x)}</Text>
      <Text style={[v.line, { color: t.fg }]}>{x.why}</Text>
      <Text style={[v.line, { color: t.mute }]}>{x.idx.length.toLocaleString()} sightings on {x.drives} drive{x.drives === 1 ? '' : 's'} · first {day(x.first)} · last {day(x.last)}</Text>
      {x.byName ? <Body mute small>Followed by its name: its Bluetooth address changes every few minutes, so other devices with the same name would be counted too.</Body> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {x.withDrives ? <HudButton primary={!yours} label={yours ? 'Not mine' : 'This is mine'} onPress={() => toggleMine([x.key], !yours)} /> : null}
        {!x.byName ? (watched
          ? <HudButton label="On alert list ✓" onPress={() => removeWatch(watchKey(x.kind, x.id))} />
          : <HudButton label="Add to alert list" onPress={() => addWatch(x.kind, x.id, x.name || x.id, `Trends: ${x.why}`)} />) : null}
        <HudButton label="Strongest" onPress={() => select(x.best)} />
      </View>
    </View>
  );
}

function GroupDetail({ g, mine, toggleMine }: { g: Group; mine: Set<string>; toggleMine: (k: string[], on: boolean) => void }) {
  const t = useTheme();
  const keys = g.items.map((x) => x.key);
  const allMine = keys.every((k) => mine.has(k));
  return (
    <View style={{ gap: 6 }}>
      <Text style={[v.line, { color: t.fg }]}>{g.why}{keys.some((k) => mine.has(k)) ? ` · ${keys.filter((k) => mine.has(k)).length} of them yours` : ''}</Text>
      {g.items.map((x) => (
        <Pressable key={x.key} onPress={() => select(x.best)}>
          <Text style={[v.line, { color: mine.has(x.key) ? t.acc : t.fg }]} numberOfLines={1}>
            {x.kind === 'wifi' ? 'WI-FI ' : 'BT '}{label(x)} <Text style={{ color: t.mute }}>· {ident(x)} · {x.withDrives} drive{x.withDrives === 1 ? '' : 's'}{mine.has(x.key) ? ' · yours' : ''}</Text>
          </Text>
        </Pressable>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <HudButton primary={!allMine} label={allMine ? 'Not mine' : 'All of these are mine'} onPress={() => toggleMine(keys, !allMine)} />
      </View>
    </View>
  );
}

const v = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tile: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, minWidth: 70, flexGrow: 1, flexBasis: 0 },
  tileNum: { fontFamily: MONO_BOLD, fontSize: 22, lineHeight: 26 },
  tileLabel: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 0.8 },
  row: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: 'rgba(0,0,0,0.3)' },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
  big: { fontFamily: MONO_BOLD, fontSize: 15 },
});
