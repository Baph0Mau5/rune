// Rites as pop-ups: what happens on the UMBRAVOX cores Rune is attuned to (a node joining or going quiet, a drive
// beginning or ending) arrives as a ward card, one at a time. Shown when the theme's "wards" rite is on, and always
// on War Rig > UMBRAVOX.
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme, MONO_MED, PIXEL } from '../ui';
import { getLink, LinkState, subscribeLink } from '../boards/link';
import { isSigilUmbravox, isUmbravox } from '../umbravox/views';
import { BoardSnap, createRiteWatch, enqueue, RiteEvent } from './events';
import { RuneText, Ward } from './kit';

const SHOW_MS = 4000;

function snap(s: LinkState): Record<string, BoardSnap> {
  const out: Record<string, BoardSnap> = {};
  for (const b of Object.values(s.boards)) {
    if (!(isSigilUmbravox(b) || (b.kind === 'biscuit' && isUmbravox(b)))) continue;
    const nodes: Record<string, number> = {};
    for (const n of Object.values(b.cnodes ?? {})) nodes[n.id] = n.lastAt;
    out[b.address] = { name: b.name, connected: b.status === 'connected', run: !!b.run, nodes };
  }
  return out;
}

// One watch for the app's whole life, stepped every second whether or not a card can show: so turning wards on
// later does not replay the past, and leaving the tab does not lose the grace.
const watch = createRiteWatch();
let waiting: RiteEvent[] = [];
const listeners = new Set<() => void>();
let started = false;
function start() {
  if (started) return;
  started = true;
  if (typeof location !== 'undefined' && /[?&]rites=/.test(location.search)) (window as any).__pushRite = pushRite; // dev: tools/shot.mjs
  let s = getLink();
  subscribeLink((n) => { s = n; });
  setInterval(() => {
    const evs = watch.step(snap(s), Date.now());
    if (evs.length) { waiting = enqueue(waiting, evs); listeners.forEach((l) => l()); }
  }, 1000);
}
/** Dev (?rites=1): play a rite by hand. */
export function pushRite(e: RiteEvent) { waiting = enqueue(waiting, [e]); listeners.forEach((l) => l()); }

export function RiteToastHost({ show }: { show: boolean }) {
  const t = useTheme();
  const [cur, setCur] = useState<RiteEvent | null>(null);
  const [, bump] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { start(); const l = () => bump((x) => x + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  useEffect(() => {
    if (!show) { waiting = []; setCur(null); return; } // nothing piles up while nobody can see it
    if (cur || !waiting.length) return;
    const [next, ...rest] = waiting;
    waiting = rest;
    setCur(next);
    timer.current = setTimeout(() => setCur(null), SHOW_MS);
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!show || !cur) return null;
  const tone = cur.tone === 'alert' ? t.alert : cur.tone === 'error' ? t.bad : t.violet;
  return (
    <View style={r.wrap} pointerEvents="none">
      <Ward run={cur.key} tone={tone} style={[r.card, { backgroundColor: t.glass, borderColor: tone }]}>
        <RuneText run={cur.key} text={cur.title} style={[r.title, { color: t.fg }]} runeColor={tone} numberOfLines={1} />
        {cur.detail ? <Text style={[r.detail, { color: t.mute }]} numberOfLines={1}>{cur.detail}</Text> : null}
      </Ward>
    </View>
  );
}

const r = StyleSheet.create({
  wrap: { position: 'absolute', top: 86, left: 0, right: 0, alignItems: 'center', zIndex: 999 },
  card: { borderWidth: 1, paddingHorizontal: 22, paddingVertical: 12, minWidth: 320, alignItems: 'center', gap: 4 },
  title: { fontFamily: PIXEL, fontSize: 22, letterSpacing: 2 },
  detail: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1.5 },
});
