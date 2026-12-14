// Turn-by-turn directions over a route from desktop/streets/worker.js (directions()): where you are
// along the line, the next step, and the panels that show it (Avicide, Drive > Streets, Drive > Live).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { bestFix } from '../boards/link';
import { MONO, MONO_MED, MONO_BOLD, useTheme } from '../ui';
import { distM, useUnits } from '../units';

export type Step = { type: 'depart' | 'turn' | 'via' | 'arrive'; mod: string; name: string; text: string; lat: number; lon: number; i: number; at: number };

const R = 6371000, RAD = Math.PI / 180;
const metres = (a: number, b: number, c: number, d: number) => {
  const x = (d - b) * RAD * Math.cos(((a + c) / 2) * RAD), y = (c - a) * RAD;
  return Math.sqrt(x * x + y * y) * R;
};

const GLYPH: Record<string, string> = {
  straight: '↑', left: '←', right: '→', 'slight-left': '↖', 'slight-right': '↗', 'sharp-left': '↙', 'sharp-right': '↘',
  uturn: '↶', ramp: '↑', 'ramp-left': '↖', 'ramp-right': '↗', merge: '⤴', via: '◆', arrive: '■',
};
export const glyphOf = (mod: string) => GLYPH[mod] ?? '↑';

const cumCache = new WeakMap<number[], Float64Array>();
function cumOf(line: number[]) {
  let c = cumCache.get(line);
  if (c) return c;
  c = new Float64Array(line.length / 2);
  for (let k = 1; k < c.length; k++) c[k] = c[k - 1] + metres(line[2 * k - 2], line[2 * k - 1], line[2 * k], line[2 * k + 1]);
  cumCache.set(line, c);
  return c;
}

export type Progress = { along: number; off: number; seg: number; next: number; toNext: number; left: number };

/** Where `pos` is along `line`. `hint` is the last segment found: a route that loops back over a
 * street (the coverage planner's do) is searched near it first, so you are not put on the wrong pass. */
export function progress(line: number[], steps: Step[], pos: [number, number], hint = 0): Progress | null {
  const n = line.length / 2;
  if (n < 2) return null;
  const cum = cumOf(line);
  const kx = Math.cos(pos[0] * RAD) * RAD * R, ky = RAD * R;
  const near = (from: number, to: number) => {
    let best = Infinity, seg = 0, f = 0;
    for (let k = Math.max(0, from); k < Math.min(n - 1, to); k++) {
      const ax = line[2 * k + 1] * kx, ay = line[2 * k] * ky, bx = line[2 * k + 3] * kx, by = line[2 * k + 2] * ky;
      const px = pos[1] * kx, py = pos[0] * ky;
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const q = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
      const d = Math.hypot(px - (ax + dx * q), py - (ay + dy * q));
      if (d < best) { best = d; seg = k; f = q; }
    }
    return { best, seg, f };
  };
  let m = near(hint - 10, hint + 400);
  if (m.best > 60) { const g = near(0, n - 1); if (g.best < m.best - 20) m = g; }
  const along = cum[m.seg] + (cum[m.seg + 1] - cum[m.seg]) * m.f;
  let next = steps.findIndex((s) => s.at > along + 8);
  if (next < 0) next = steps.length - 1;
  return { along, off: m.best, seg: m.seg, next, toNext: Math.max(0, (steps[next]?.at ?? cum[n - 1]) - along), left: Math.max(0, cum[n - 1] - along) };
}

/** Follows the GPS along a route; null without a fix or a route. */
export function useProgress(line: number[] | undefined, steps: Step[] | undefined): Progress | null {
  const [p, setP] = useState<Progress | null>(null);
  const hint = useRef(0);
  useEffect(() => {
    hint.current = 0;
    if (!line || line.length < 4 || !steps?.length) { setP(null); return; }
    const tick = () => {
      const f = bestFix();
      const r = f ? progress(line, steps, [f.lat, f.lon], hint.current) : null;
      if (r) hint.current = r.seg;
      setP(r);
    };
    tick();
    const i = setInterval(tick, 1500);
    return () => clearInterval(i);
  }, [line, steps]);
  return p;
}

const round = (m: number) => (m < 100 ? Math.round(m / 10) * 10 : m < 1000 ? Math.round(m / 50) * 50 : Math.round(m / 100) * 100);

/** The next turn, big, and the one after it. Without a fix it shows the first step. */
export function NextTurn({ line, steps, compact }: { line: number[]; steps: Step[]; compact?: boolean }) {
  const t = useTheme();
  useUnits();
  const p = useProgress(line, steps);
  if (!steps.length) return null;
  const k = p ? p.next : Math.min(1, steps.length - 1);
  const s = steps[k], after = steps[k + 1];
  const offRoute = p && p.off > 80;
  const soon = p && p.toNext < 150;
  return (
    <View style={[n.box, { borderColor: soon ? t.acc : t.line2 }, compact && n.compact]}>
      <Text style={[n.glyph, { color: soon ? t.acc : t.fg }, compact && { fontSize: 28, width: 34 }]}>{glyphOf(s.mod)}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[n.dist, { color: soon ? t.acc : t.fg }]} numberOfLines={1}>{p ? (s.type === 'arrive' && p.toNext < 30 ? 'Arriving' : `In ${distM(round(p.toNext))}`) : 'Start'}</Text>
        <Text style={[n.text, { color: t.fg }]} numberOfLines={2}>{s.text}</Text>
        {after && !compact ? <Text style={[n.then, { color: t.mute }]} numberOfLines={1}>Then {glyphOf(after.mod)} {after.text}</Text> : null}
        {offRoute ? <Text style={[n.then, { color: t.bad }]} numberOfLines={1}>Off the route by {distM(round(p!.off))}</Text> : null}
      </View>
    </View>
  );
}

/** Every step, the next one marked. max: the height it scrolls in; 0 grows to fit (inside a panel that scrolls). */
export function StepList({ line, steps, max = 400 }: { line: number[]; steps: Step[]; max?: number }) {
  const t = useTheme();
  useUnits();
  const p = useProgress(line, steps);
  const rows = useMemo(() => steps.map((s, k) => ({ s, k, leg: k + 1 < steps.length ? steps[k + 1].at - s.at : 0 })), [steps]);
  return (
    <ScrollView style={max ? { maxHeight: max } : undefined} scrollEnabled={!!max} contentContainerStyle={{ gap: 2 }}>
      {rows.map(({ s, k, leg }) => {
        const past = p ? s.at < p.along - 8 : false, here = p?.next === k;
        return (
          <View key={k} style={[n.row, here && { backgroundColor: 'rgba(200,255,46,0.08)' }]}>
            <Text style={[n.rowGlyph, { color: here ? t.acc : past ? t.mute : t.fg }]}>{glyphOf(s.mod)}</Text>
            <Text style={[n.rowText, { color: past ? t.mute : t.fg }]} numberOfLines={2}>{s.text}</Text>
            {leg ? <Text style={[n.rowDist, { color: t.mute }]}>{distM(round(leg))}</Text> : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const n = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: 'rgba(5,7,10,0.92)' },
  compact: { paddingVertical: 5, gap: 8 },
  glyph: { fontFamily: MONO_BOLD, fontSize: 40, lineHeight: 44, width: 46, textAlign: 'center' },
  dist: { fontFamily: MONO_BOLD, fontSize: 18, letterSpacing: 0.4 },
  text: { fontFamily: MONO_MED, fontSize: 13 },
  then: { fontFamily: MONO, fontSize: 11, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 3, paddingHorizontal: 4 },
  rowGlyph: { fontFamily: MONO_BOLD, fontSize: 16, width: 20, textAlign: 'center' },
  rowText: { fontFamily: MONO, fontSize: 12, flex: 1 },
  rowDist: { fontFamily: MONO, fontSize: 11 },
});
