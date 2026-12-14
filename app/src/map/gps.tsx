// Map tab, left side: every device that gives Rune a position, and which one Rune is using.
// Rune takes one source at a time (boards/link.web.ts bestFix): this computer's GPS (gpsd) first,
// else the freshest board, and stays with it while its fix is fresh.
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Body, Heading, Panel, Tag } from '../hudkit';
import { MONO, MONO_MED, useTheme } from '../ui';
import { bestFix, connected, LOCAL_GPS_NAME } from '../boards/link';
import { useLink } from '../boards/views';
import type { BoardLive } from '../boards/types';
import { height, speed, useUnits } from '../units';
import { coords } from '../privacy';

const age = (at?: number | null) => {
  if (!at) return '—';
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
};

type Src = { key: string; name: string; state: 'fix' | 'search' | 'none'; inUse: boolean; lines: string[] };

function boardSource(b: BoardLive, using: string | null): Src | null {
  const fresh = !!b.gps && !!b.gpsAt && Date.now() - b.gpsAt < 10000;
  const g: any = b.gps, st = b.gpsstat;
  if (!b.gps && !st && !b.info?.gps) return null;            // no GPS on this board at all
  const via = g?.src === 'module' ? 'GPS module' : g?.src === 'phone' ? 'phone' : b.kind === 'flipper' ? 'Flipper header' : 'board GPS';
  if (fresh && g.fix > 0) {
    return { key: b.address, name: b.name, state: 'fix', inUse: using === b.name, lines: [
      `${via} · ${g.sats} sats${g.fix ? ` · ${g.fix >= 3 ? '3D' : '2D'}` : ''}`,
      coords(g.lat, g.lon),
      `${height(g.alt ?? 0)} · ${speed(g.spd ?? 0)} · ${age(b.gpsAt)}`,
    ] };
  }
  const view = st?.view ?? (fresh ? g?.sats : undefined);
  return { key: b.address, name: b.name, state: st?.data || fresh ? 'search' : 'none', inUse: false, lines: [
    st?.data || fresh ? `${via} · searching${view != null ? ` · ${view} in view` : ''}` : `${via} · no data yet${st?.ev === 'lost' ? ' (lost)' : ''}`,
  ] };
}

/** The GPS sources, the one in use first, and the fix Rune is using. Refreshes every 2 s. */
export function useGpsSources() {
  useUnits();
  const l = useLink();
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 2000); return () => clearInterval(i); }, []);
  const fix = bestFix();
  const using = fix?.from ?? null;
  const out: Src[] = [];
  const g = l.local;
  if (g && g.status !== 'down') {
    const ok = g.mode >= 2 && g.lat != null && g.lon != null && Date.now() - g.at <= 10000;
    out.push({ key: 'local', name: 'This computer', state: ok ? 'fix' : g.status === 'ok' ? 'search' : 'none', inUse: using === LOCAL_GPS_NAME,
      lines: ok ? [
        `gpsd · ${(g.device ?? '').replace(/^\/dev\//, '') || 'receiver'} · ${g.mode}D${g.used != null ? ` · ${g.used}/${g.seen ?? 0} sats` : ''}`,
        coords(g.lat!, g.lon!),
        `${height(g.alt ?? 0)}${g.speed != null ? ` · ${speed(g.speed)}` : ''}${g.hdop != null ? ` · HDOP ${g.hdop.toFixed(1)}` : ''} · ${age(g.at)}`,
      ] : [g.status === 'nodevice' ? 'gpsd · no receiver (GPS rail off?)' : `gpsd · searching${g.used != null ? ` · ${g.used}/${g.seen ?? 0} sats` : ''}`] });
  }
  for (const b of connected(l)) { const s = boardSource(b, using); if (s) out.push(s); }
  out.sort((a, b) => Number(b.inUse) - Number(a.inUse) || (a.state === 'fix' ? -1 : 0) - (b.state === 'fix' ? -1 : 0));
  return { out, fix };
}

/** The HUD's left column, under the session block: every GPS source in a few lines each. */
export function GpsColumn({ compact }: { compact?: boolean }) {
  const t = useTheme();
  const { out, fix } = useGpsSources();
  return (
    <View style={{ gap: 0 }}>
      <View style={[c.head, { backgroundColor: t.acc2 }]}>
        <Text style={[c.headText, { color: '#000' }]}>{`GPS · ${out.filter((s) => s.state === 'fix').length}/${out.length} FIX`}</Text>
      </View>
      <View style={[c.body, { backgroundColor: t.glass }, compact && { paddingVertical: 6, gap: 6 }]}>
        {out.length === 0 ? <Text style={[c.line, { color: t.mute }]}>No GPS source</Text> : out.slice(0, compact ? 3 : 5).map((s) => (
          <View key={s.key} style={{ gap: 1 }}>
            <View style={c.row}>
              <View style={[c.dot, { backgroundColor: s.inUse ? t.acc : s.state === 'fix' ? 'rgba(200,255,46,0.45)' : s.state === 'search' ? t.acc2 : t.mute }]} />
              <Text style={[c.name, { color: t.fg }]} numberOfLines={1}>{s.name}</Text>
              <Text style={[c.tag, { color: s.inUse ? t.acc : t.mute }]}>{s.inUse ? 'IN USE' : s.state === 'fix' ? 'FIX' : s.state === 'search' ? 'SEARCH' : 'NO DATA'}</Text>
            </View>
            <Text style={[c.line, { color: t.mute }]} numberOfLines={1}>{s.lines[0]}</Text>
            {s.inUse && s.lines[1] ? <Text style={[c.line, { color: t.mute }]} numberOfLines={1}>{s.lines[1]}</Text> : null}
          </View>
        ))}
        {out.length > (compact ? 3 : 5) ? <Text style={[c.line, { color: t.mute }]}>{`+${out.length - (compact ? 3 : 5)} more`}</Text> : null}
        {!fix && out.length ? <Text style={[c.line, { color: t.mute }]}>No position yet</Text> : null}
      </View>
    </View>
  );
}

export function GpsSources() {
  const t = useTheme();
  const { out, fix } = useGpsSources();
  return (
    <Panel style={{ flex: 0.85, minWidth: 230, gap: 8 }}>
      <Heading>{`GPS · ${out.filter((s) => s.state === 'fix').length} WITH A FIX`}</Heading>
      <Body mute small>{fix ? `Rune uses ${fix.from === LOCAL_GPS_NAME ? 'this computer' : fix.from}: one source at a time, this computer first, then the freshest board.` : 'No position yet: captures are counted but not mapped.'}</Body>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
        {out.length === 0 ? <Body mute>No GPS anywhere: no gpsd on this computer and no connected board with a GPS.</Body> : out.map((s) => (
          <View key={s.key} style={[v.card, { borderColor: s.inUse ? t.acc : s.state === 'fix' ? 'rgba(200,255,46,0.4)' : t.line }]}>
            <View style={v.head}>
              <Text style={[v.title, { color: t.fg }]} numberOfLines={1}>{s.name}</Text>
              <Tag kind={s.inUse ? 'lime' : s.state === 'fix' ? 'plain' : 'pink'}>{s.inUse ? 'IN USE' : s.state === 'fix' ? 'FIX' : s.state === 'search' ? 'SEARCHING' : 'NO DATA'}</Tag>
            </View>
            {s.lines.map((x, i) => <Text key={i} style={[v.mono, { color: i === 0 ? t.fg : t.mute }]} numberOfLines={1}>{x}</Text>)}
          </View>
        ))}
      </ScrollView>
    </Panel>
  );
}

const c = StyleSheet.create({
  head: { paddingHorizontal: 16, paddingVertical: 7 },
  headText: { fontFamily: MONO_MED, fontSize: 13, letterSpacing: 1 },
  body: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { fontFamily: MONO_MED, fontSize: 12, flex: 1, minWidth: 0 },
  tag: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 0.6 },
  line: { fontFamily: MONO, fontSize: 11, lineHeight: 15, paddingLeft: 14 },
});

const v = StyleSheet.create({
  card: { borderWidth: 1, borderLeftWidth: 4, padding: 8, gap: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontFamily: MONO_MED, fontSize: 14, flex: 1, minWidth: 0 },
  mono: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
});
