// Rune's motion rules (redesign 2026-12-09, from a 60 fps study of the reference footage):
// the moment of change is a cut; what arrives resolves out of pixel noise in 30 fps steps, the menu
// first, then the page, then the side panel; the top strip and the key bar never move.
// Web only (the desktop app); elsewhere these render their children as they are.
import React, { useLayoutEffect, useRef } from 'react';
import { Platform, StyleProp, View, ViewStyle } from 'react-native';
import { getTheme } from './theme/store';

const WEB = Platform.OS === 'web' && typeof window !== 'undefined';
const STEP = 1000 / 30;     // one animation step: every other frame at 60 fps
const INK = '#0A0A0C';
const NOISE = ['#16161B', '#1D1D23', '#26262D', '#30303A', '#3C3C47', '#4A4A55'];

const reduced = () => WEB && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Resolves its children out of pixel noise whenever `k` changes (and when it first appears).
 * group: when it changed since last time, the full build runs (wait `delay`, then `steps`);
 * when only `k` changed inside the same group, the quick in-page swap runs (no wait, 3 steps).
 * The content underneath is real from the first frame: focus and keys work while it resolves.
 */
export function Resolve({ k, group, delay = 0, steps = 5, cell = 10, style, children }: {
  k: string; group?: string; delay?: number; steps?: number; cell?: number; style?: StyleProp<ViewStyle>; children: React.ReactNode;
}) {
  const ref = useRef<any>(null);
  const last = useRef<{ k: string; group?: string } | null>(null);
  useLayoutEffect(() => {
    if (!WEB || reduced() || getTheme().frame === 'grimoire') return; // the Grimoire frame: windows arrive by a ward instead (hudkit Panel)
    const prev = last.current;
    last.current = { k, group };
    if (prev && prev.k === k) return;
    const quick = !!prev && group !== undefined && prev.group === group;
    return noise(ref.current as HTMLElement | null, quick ? 0 : delay, quick ? 3 : steps, cell);
  }, [k, group]); // eslint-disable-line react-hooks/exhaustive-deps
  return <View ref={ref} style={style}>{children}</View>;
}

/** Cover el with a canvas: ink until `delay`, then grey blocks that clear at random over `steps` steps. */
function noise(el: HTMLElement | null, delay: number, steps: number, cell: number): (() => void) | undefined {
  if (!el) return;
  const w = el.clientWidth, h = el.clientHeight;
  if (w < 4 || h < 4) return;
  const c = document.createElement('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = Math.ceil(w * dpr); c.height = Math.ceil(h * dpr);
  Object.assign(c.style, { position: 'absolute', left: '0', top: '0', width: `${w}px`, height: `${h}px`, pointerEvents: 'none', zIndex: '50' });
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.appendChild(c);
  const g = c.getContext('2d');
  if (!g) { c.remove(); return; }
  g.scale(dpr, dpr);
  const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
  // Each block clears at a random step; a few clear at once so the shape shows straight away.
  const clearAt = new Uint8Array(cols * rows);
  for (let i = 0; i < clearAt.length; i++) clearAt[i] = Math.random() < 0.2 ? 0 : 1 + Math.floor(Math.random() * steps);
  g.fillStyle = INK; g.fillRect(0, 0, w, h);
  let step = -1, timer: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    step++;
    if (step > steps) { c.remove(); return; }
    g.clearRect(0, 0, w, h);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (clearAt[y * cols + x] <= step) continue;
      g.fillStyle = NOISE[(Math.random() * NOISE.length) | 0];
      g.fillRect(x * cell, y * cell, cell, cell);
    }
    timer = setTimeout(tick, STEP);
  };
  timer = setTimeout(tick, delay);
  return () => { if (timer) clearTimeout(timer); c.remove(); };
}

// ---------- loader ----------

let styled = false;
function addStyle() {
  if (styled || !WEB) return;
  styled = true;
  const s = document.createElement('style');
  // A grey lattice; one lime pixel ignites at the base and the signal climbs to the tips, 2 s a loop.
  s.textContent = `@keyframes rune-sig{0%,100%{background:#2A2A31}6%{background:#C8FF2E}22%{background:#6E8A1E}40%{background:#2A2A31}}
.rune-sig i{display:block;width:3px;height:3px;background:#2A2A31;animation:rune-sig 2s steps(24,end) infinite}
@media (prefers-reduced-motion: reduce){.rune-sig i{animation:none}}`;
  document.head.appendChild(s);
}

// The glyph: an antenna mast with two arcs each side (1 = a pixel), read bottom to top.
const GLYPH = [
  '1.....1',
  '.1...1.',
  '1.1.1.1',
  '.1.1.1.',
  '...1...',
  '...1...',
  '...1...',
];

/** Rune's loading mark: a signal climbing an antenna lattice. Web only; elsewhere a dim square. */
export function Loader({ size = 1, label = 'Loading' }: { size?: number; label?: string }) {
  if (!WEB) return <View accessibilityLabel={label} style={{ width: 21 * size, height: 21 * size, backgroundColor: '#2A2A31' }} />;
  addStyle();
  const rows = GLYPH.length;
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label}
      style={{ flexDirection: 'column', gap: 0, transform: [{ scale: size }] }}>
      {GLYPH.map((r, y) => (
        <View key={y} style={{ flexDirection: 'row' }}>
          {r.split('').map((ch, x) => ch === '1'
            ? <View key={x} style={{ width: 3, height: 3 }}>
                {/* the delay climbs from the base row up and out from the mast */}
                <SigPixel d={(rows - 1 - y) * 90 + Math.abs(x - 3) * 60} />
              </View>
            : <View key={x} style={{ width: 3, height: 3 }} />)}
        </View>
      ))}
    </View>
  );
}

function SigPixel({ d }: { d: number }) {
  // A raw element so the CSS animation and its delay apply as written.
  return React.createElement('span', { className: 'rune-sig', style: { display: 'block' } },
    React.createElement('i', { style: { animationDelay: `${d}ms` } }));
}
