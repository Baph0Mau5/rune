// Level up (motion rule 9, from the 60 fps study): it reads as a verification. Lime tiles flip
// one at a time while CHECK OK ticks down the rows, LEVEL UP blinks twice, then a hard cut to the
// reward card, which grows from 92 % in 3 frames and brightens over 8. About 0.7 s, then the card
// holds until it is dismissed (any key, a click) or for 4 s. Plays once per new level: the last
// level seen is kept on this computer, and the first count only records it. After a run the war
// drive breakdown (devices/debrief.tsx) shows this card itself, once its tally is done.
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { MONO, MONO_MED, PIXEL, SANS_BOLD, useTheme } from '../ui';
import { currentLevel, levelUpHeld, useProfile } from './store';
import { TIERS } from './xp';

const WEB = Platform.OS === 'web' && typeof window !== 'undefined';
const KEY = 'rune.levelSeen';
const div = (style: React.CSSProperties, children?: React.ReactNode, key?: React.Key) => React.createElement('div', { style, key }, children);

let styled = false;
function addStyle() {
  if (styled || !WEB) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `@keyframes rune-lu-on{from{opacity:1}to{opacity:1}}
@keyframes rune-lu-blink{0%,40%{opacity:1}41%,60%{opacity:.3}61%,80%{opacity:0}81%,100%{opacity:1}}
@keyframes rune-lu-pop{0%{transform:scale(.92);filter:brightness(.2)}38%{transform:scale(1)}100%{transform:scale(1);filter:brightness(1)}}`;
  document.head.appendChild(s);
}

export function LevelUp() {
  const p = useProfile();
  const L = currentLevel(p);
  const [show, setShow] = useState<{ from: number; to: number } | null>(null);
  useEffect(() => {
    if (!WEB || !L) return;
    const seen = Number(window.localStorage.getItem(KEY) || 0);
    if (seen && L.level > seen && !levelUpHeld()) setShow({ from: seen, to: L.level });
    if (L.level !== seen) window.localStorage.setItem(KEY, String(L.level));
  }, [L?.level]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) return null;
  return <Celebration from={show.from} to={show.to} onDone={() => setShow(null)} />;
}

export function Celebration({ from, to, onDone }: { from: number; to: number; onDone: () => void }) {
  const t = useTheme();
  addStyle();
  const reduced = WEB && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const CUT = reduced ? 0 : 583;
  const [phase, setPhase] = useState<'check' | 'card'>(reduced ? 'card' : 'check');
  const done = useRef(onDone); done.current = onDone;
  useEffect(() => {
    const a = setTimeout(() => setPhase('card'), CUT);
    const b = setTimeout(() => done.current(), CUT + 4000);
    const key = () => done.current();
    const c = setTimeout(() => window.addEventListener('keydown', key, { once: true }), CUT);
    return () => { clearTimeout(a); clearTimeout(b); clearTimeout(c); window.removeEventListener('keydown', key); };
  }, [CUT]);
  // The finish this level opened, if any (the highest one between the old level and the new).
  const tier = [...TIERS].reverse().find((x) => x.level > from && x.level <= to);
  const tiles = useRef(Array.from({ length: 12 }, () => [40 + Math.random() * 160, 200 + Math.random() * 180])).current;
  const at = (ms: number) => ({ opacity: 0, animation: `rune-lu-on 17ms steps(1,end) ${ms}ms forwards` });
  return (
    <Pressable onPress={onDone} accessibilityRole="alert" accessibilityLabel={`Level up: level ${to}${tier ? `, ${tier.label} unlocked` : ''}`}
      style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: 'rgba(10,10,12,0.9)', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
      {phase === 'check' ? (
        div({ display: 'flex', alignItems: 'center', gap: 18 }, [
          div({ display: 'flex', flexDirection: 'column', gap: 8 }, [0, 1, 2, 3].map((r) =>
            div({ height: 28, display: 'flex', alignItems: 'center', fontFamily: MONO, fontSize: 10, letterSpacing: 1, color: t.acc, ...at(90 + r * 90) }, 'CHECK OK', r)), 'c'),
          div({ display: 'grid', gridTemplateColumns: 'repeat(3, 54px)', gap: '8px 10px' }, tiles.map(([a, z], i) =>
            div({ position: 'relative', width: 54, height: 28, background: t.acc }, div({
              position: 'absolute', left: 20, top: 8, width: 14, height: 12, background: '#141418', opacity: 0,
              animation: `rune-lu-on 50ms steps(1,end) ${Math.round(a)}ms, rune-lu-on 50ms steps(1,end) ${Math.round(z)}ms`,
            }), i)), 'g'),
          div({ writingMode: 'vertical-rl', fontFamily: PIXEL, fontSize: 22, letterSpacing: 2, color: t.acc, animation: 'rune-lu-blink 150ms linear 417ms both' }, 'LEVEL UP!', 'b'),
        ])
      ) : (
        div({ width: 380, animation: reduced ? undefined : 'rune-lu-pop 133ms steps(8,end) both' },
          <View style={{ borderWidth: 1, borderColor: '#3A2A55', backgroundColor: '#120D19' }}>
            <View style={{ backgroundColor: t.violet, paddingHorizontal: 10, paddingVertical: 5, flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2, color: '#000' }}>{tier ? 'BOARD FINISH UNLOCKED' : 'LEVEL UP'}</Text>
              <Text style={{ fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2, color: '#000' }}>{`LV ${to}`}</Text>
            </View>
            <View style={{ padding: 14, flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <View style={{ width: 64, height: 64, borderWidth: 2, borderColor: t.acc, backgroundColor: '#0A0A0C', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontFamily: PIXEL, fontSize: 22, color: t.acc }}>{to}</Text>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontFamily: SANS_BOLD, fontSize: 18, color: t.fg }}>{tier ? tier.label : `Level ${to}`}</Text>
                <Text style={{ fontFamily: MONO, fontSize: 11, lineHeight: 16, color: t.sub }}>{tier ? `${tier.text} Pick it per board in Profile › Unlocks.` : 'Keep driving: the next finish is on Profile › Levels.'}</Text>
              </View>
            </View>
          </View>)
      )}
    </Pressable>
  );
}
