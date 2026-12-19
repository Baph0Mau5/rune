// How much the rites move, and the gate that stops them when nobody is looking.
// Motion is CSS keyframes on the desktop app (web), so nothing re-renders per frame. The gate pauses every
// rite animation while the window is hidden or unfocused, or after 5 minutes without input; the next input
// resumes them. Elsewhere (phone builds) the rites draw still.
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { getTheme } from '../theme/store';
import { Motion, motionOf } from '../theme/palette';

export const WEB = Platform.OS === 'web' && typeof window !== 'undefined' && typeof document !== 'undefined';
const RQ = '(prefers-reduced-motion: reduce)';
const IDLE_MS = 5 * 60 * 1000;

/** full: everything moves. calm: one-shot reveals only, nothing loops. off: still. */
export function useMotion(): Motion {
  const [reduced, setReduced] = useState(() => WEB && !!window.matchMedia?.(RQ).matches);
  useEffect(() => {
    if (!WEB || !window.matchMedia) return;
    const m = window.matchMedia(RQ);
    const f = () => setReduced(m.matches);
    m.addEventListener?.('change', f);
    return () => m.removeEventListener?.('change', f);
  }, []);
  return WEB ? motionOf(getTheme(), reduced) : 'off';
}

// Every looping rite keeps time from one clock, so a contact lights exactly as the beam crosses it,
// however late it was drawn.
const EPOCH = WEB ? performance.now() : 0;
/** A CSS animation-delay that puts a `periodMs` loop at `frac` (0..1) behind the shared clock. */
export function sync(periodMs: number, frac = 0): string {
  const v = (((performance.now() - EPOCH - frac * periodMs) % periodMs) + periodMs) % periodMs;
  return `${-Math.round(v)}ms`;
}

export const RITE_CSS = `
html[data-rite-hold] [class*="rite-"] { animation-play-state: paused !important; }
@keyframes rite-spin { to { transform: rotate(360deg); } }
@keyframes rite-spin-r { to { transform: rotate(-360deg); } }
.rite-spin { animation: rite-spin var(--rite-d, 4s) linear infinite; transform-origin: 50% 50%; }
.rite-spin-r { animation: rite-spin-r var(--rite-d, 120s) linear infinite; transform-origin: 50% 50%; }
@keyframes rite-contact { 0% { opacity: 1; transform: scale(1.7); } 12% { transform: scale(1); } 75%, 100% { opacity: .3; } }
.rite-contact { animation: rite-contact 4s linear infinite; }
@keyframes rite-candle { 0% { opacity: .55; } 13% { opacity: .9; } 21% { opacity: .6; } 38% { opacity: .85; } 52% { opacity: .5; } 67% { opacity: .95; } 81% { opacity: .62; } 100% { opacity: .55; } }
.rite-candle { animation: rite-candle 5.3s linear infinite; }
@keyframes rite-burn { from { color: var(--rite-ember); } to { color: var(--rite-bone); } }
.rite-burn { animation: rite-burn 1.2s ease-out both; }
@keyframes rite-ember { 0% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(-24px); opacity: 0; } }
.rite-ember { animation: rite-ember 2s linear infinite; transform-box: fill-box; }
@keyframes rite-flow { to { stroke-dashoffset: -7.5; } }
.rite-flow { animation: rite-flow .6s linear infinite; }
@keyframes rite-flicker { 0%, 100% { opacity: .5; } 30% { opacity: .75; } 55% { opacity: .42; } 80% { opacity: .68; } }
.rite-flicker { animation: rite-flicker 7.1s linear infinite; }
@keyframes rite-ward { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }
.rite-ward { animation: rite-ward 950ms linear both; }
@keyframes rite-unveil { from { opacity: 1; } to { opacity: 0; } }
.rite-unveil { animation: rite-unveil 250ms ease-out both; }
@keyframes rite-wash { 0% { opacity: 0; } 10% { opacity: 1; } 100% { opacity: 0; } }
.rite-wash { animation: rite-wash 300ms ease-out both; }
@keyframes rite-strike { 0% { transform: scale(1.6); opacity: 0; } 30% { opacity: 1; } 100% { transform: scale(1); opacity: .35; } }
@keyframes rite-strike-out { from { opacity: .35; } to { opacity: 0; } }
.rite-strike { animation: rite-strike 90ms ease-in both, rite-strike-out 400ms ease-out 300ms forwards; transform-origin: 50% 50%; }
@keyframes rite-trace { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
.rite-trace { stroke-dasharray: 1; animation: rite-trace 300ms linear both; }
@keyframes rite-seal { 0% { opacity: 0; transform: translate(-50%, 50%) scale(.4); } 30% { opacity: 1; transform: translate(-50%, 50%) scale(1.5); } 100% { opacity: 0; transform: translate(-50%, 50%) scale(1); } }
.rite-seal { animation: rite-seal 320ms ease-out 390ms both; }
@keyframes rite-cool { from { stroke: var(--rite-ember); } to { stroke: var(--rite-blood); } }
.rite-trace.rite-cool { animation: rite-trace 300ms linear both, rite-cool 600ms ease-in 300ms both; }
@keyframes rite-rise { 0% { opacity: 0; transform: translateY(0); } 15% { opacity: 1; } 100% { opacity: 0; transform: translateY(-26px); } }
.rite-rise { animation: rite-rise 800ms ease-out 420ms both; }
@keyframes rite-ember-c { 0% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(calc(-1 * var(--rise, 24px))); opacity: 0; } }
.rite-ember-c { animation-name: rite-ember-c; animation-timing-function: linear; animation-iteration-count: infinite; }
@keyframes rite-spark { 0% { opacity: 1; transform: translate(0, 0); } 50% { opacity: 1; transform: translate(var(--dx), var(--dy)); } 50.1%, 100% { opacity: 0; transform: translate(var(--dx), var(--dy)); } }
@keyframes rite-spark-flash { 0%, 49.9% { opacity: 0; } 50% { opacity: 1; } 59%, 100% { opacity: 0; } }
.rite-spark, .rite-spark-flash { animation-duration: 1000ms; animation-timing-function: linear; animation-iteration-count: infinite; opacity: 0; }
.rite-spark { animation-name: rite-spark; }
.rite-spark-flash { animation-name: rite-spark-flash; }
@keyframes rite-trace7 { from { stroke-dashoffset: 0; } to { stroke-dashoffset: -7; } }
.rite-trace7 { animation: rite-trace7 3500ms linear infinite; }
`;

let started = false;
/** Once, at start: the rite stylesheet and the pause gate. */
export function startMotionGate() {
  if (!WEB || started) return;
  started = true;
  const st = document.createElement('style');
  st.id = 'rune-rites';
  st.textContent = RITE_CSS;
  document.head.appendChild(st);
  const html = document.documentElement;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let idleHeld = false;
  const apply = () => {
    const hold = document.hidden || !document.hasFocus() || idleHeld;
    if (hold) html.dataset.riteHold = '1'; else delete html.dataset.riteHold;
  };
  const poke = () => {
    if (idle) clearTimeout(idle);
    if (idleHeld) { idleHeld = false; apply(); }
    idle = setTimeout(() => { idleHeld = true; apply(); }, IDLE_MS);
  };
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, poke, { passive: true });
  // Gamepads (the Steam Deck, uConsole) speak through keypad.ts as key events, so keydown covers them.
  document.addEventListener('visibilitychange', apply);
  window.addEventListener('focus', apply);
  window.addEventListener('blur', apply);
  poke();
  apply();
}
