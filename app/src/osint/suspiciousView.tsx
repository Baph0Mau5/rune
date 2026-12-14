// SIGINT > Suspicious: every device in past wardrives that matches known surveillance gear or attack
// tools (osint/suspicious.ts), on the map and in a list, each one a click from the alert list.
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, Cell, Col, Heading, HudButton, Panel, Screen } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { OsintMap } from './map';
import { loadOsint, osintSupported, select, sightingsOf } from './store';
import { SUS, SUS_COLOR, SusDevice, SusType, suspicious } from './suspicious';
import { Selected, useOsint } from './views';
import { addWatch, watchKey } from '../alerts/store';
import { useAlerts } from '../alerts/views';
import { AvicideButton } from '../avicide/button';
import { goTo } from '../nav';

type Group = 'surveillance' | 'attack' | 'home';
const GROUPS: { id: Group; label: string }[] = [
  { id: 'surveillance', label: 'Surveillance' }, { id: 'attack', label: 'Attack tools' }, { id: 'home', label: 'Home cameras' },
];
const LAYERS = { heat: false, routes: true, wifi: true, ble: true, subghz: false, lora: false, adsb: false };
const when = (t: number) => (t && Number.isFinite(t) ? new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

export function SuspiciousView() {
  const t = useTheme();
  const s = useOsint();
  const alerts = useAlerts();
  // Home cameras (Ring, security cameras) are everywhere: off until asked for.
  const [on, setOn] = useState<Record<Group, boolean>>({ surveillance: true, attack: true, home: false });
  const [type, setType] = useState<SusType | null>(null);
  useEffect(() => { if (!s.data && !s.loading) loadOsint(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => suspicious(s.data), [s.data]);
  const shown = useMemo(() => all.filter((x) => on[SUS[x.hit.type].group] && (!type || x.hit.type === type)), [all, on, type]);
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const x of all) { c[x.hit.type] = (c[x.hit.type] ?? 0) + 1; c[SUS[x.hit.type].group] = (c[SUS[x.hit.type].group] ?? 0) + 1; } return c; }, [all]);
  const matches = useMemo(() => shown.flatMap((x) => x.idx).slice(0, 20000), [shown]);
  const sightings = useMemo(() => (s.data && s.selected != null ? sightingsOf(s.selected) : []), [s.data, s.selected]);
  const types = (Object.keys(SUS) as SusType[]).filter((k) => counts[k] && on[SUS[k].group]);
  const listed = (x: SusDevice) => alerts.list.some((w) => w.key === watchKey(x.kind, x.id));
  const addAll = () => { for (const x of shown) if (!listed(x)) addWatch(x.kind, x.id, x.name || x.id, `${SUS[x.hit.type].label}: ${x.hit.vendor}`); };
  if (!osintSupported()) return <Panel><Heading>SUSPICIOUS</Heading><Body>This reads the master log on this computer: it works in the desktop app.</Body></Panel>;
  return (
    <Screen>
      <Cell flex={2.4}>
        <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
          <View style={v.chips}>
            {GROUPS.map((g) => (
              <Pressable key={g.id} onPress={() => { setOn({ ...on, [g.id]: !on[g.id] }); setType(null); }} accessibilityRole="switch" accessibilityState={{ checked: on[g.id] }}
                style={[v.chip, { borderColor: on[g.id] ? SUS_COLOR[g.id] : 'rgba(255,255,255,0.15)' }]}>
                <View style={[v.swatch, { backgroundColor: on[g.id] ? SUS_COLOR[g.id] : 'transparent', borderColor: SUS_COLOR[g.id] }]} />
                <Text style={[v.chipText, { color: on[g.id] ? t.fg : t.mute }]}>{g.label}</Text>
                <Text style={[v.chipText, { color: on[g.id] ? SUS_COLOR[g.id] : t.mute }]}>{(counts[g.id] ?? 0).toLocaleString()}</Text>
              </Pressable>
            ))}
          </View>
          <View style={v.chips}>
            <HudButton label="All kinds" primary={!type} onPress={() => setType(null)} />
            {types.map((k) => <HudButton key={k} label={`${SUS[k].label} ${counts[k]}`} primary={type === k} onPress={() => setType(type === k ? null : k)} />)}
          </View>
          {s.loading && !s.data ? <Body small>Reading the master log and the other wardrive logs…</Body> : null}
          <OsintMap data={s.data} layers={LAYERS} matches={matches} selected={s.selected} sightings={sightings} onSelect={select} />
        </View>
      </Cell>
      <Col>
        <Panel style={{ gap: 6 }}>
          <Heading>{`SUSPICIOUS · ${shown.length.toLocaleString()}`}</Heading>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <AvicideButton count={(counts.flock ?? 0) + (counts.alpr ?? 0)} onPress={() => goTo('osint', 'avicide')} />
            <Body mute small style={{ flexShrink: 1 }}>Drive to each Flock / ALPR camera and confirm it with a photo.</Body>
          </View>
          <Body mute small>Matched on Wi-Fi MAC prefixes, SSIDs and Bluetooth names, the same signatures the boards use. Trackers (AirTag, Tile, SmartTag) and Remote ID need the live advert, so only the boards' own detection catches those.</Body>
          {shown.length ? <View style={{ flexDirection: 'row' }}><HudButton label={`Add all ${shown.length} to alert list`} onPress={addAll} /></View> : null}
          {!s.data ? null : shown.length === 0 ? <Body mute>Nothing suspicious in the logs for the kinds switched on.</Body> : shown.slice(0, 400).map((x) => {
            const sel = s.selected != null && x.idx.includes(s.selected);
            const g = SUS[x.hit.type].group;
            return (
              <Pressable key={x.key} onPress={() => select(x.best)} accessibilityRole="button">
                {({ hovered }: any) => (
                  <View style={[v.row, { borderColor: sel ? '#ffe000' : hovered ? t.acc : 'rgba(255,255,255,0.08)' }]}>
                    <Text style={[v.line, { color: t.fg }]} numberOfLines={1}>
                      <Text style={{ color: SUS_COLOR[g] }}>{SUS[x.hit.type].label.toUpperCase()} </Text>{x.name || '<no name>'}{listed(x) ? '  ⚑' : ''}
                    </Text>
                    <Text style={[v.line, { color: t.mute }]} numberOfLines={1}>{x.hit.vendor} · {x.hit.why} · {x.id} · {x.idx.length}× · last {when(x.last)}</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
          {shown.length > 400 ? <Body mute small>Showing the 400 seen most recently. Narrow it with the kinds above.</Body> : null}
        </Panel>
        <Selected s={s} />
      </Col>
    </Screen>
  );
}

const v = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: 'rgba(10,10,13,0.94)' },
  swatch: { width: 10, height: 10, borderWidth: 1.5 },
  chipText: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 0.4 },
  row: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: 'rgba(0,0,0,0.3)' },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 16 },
});
