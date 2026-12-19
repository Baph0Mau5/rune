// The Grimoire Seal, from UMBRAVOX's T-Display coordinator (ui/seal_render.h), redrawn for Rune at any size.
// Drawn in the device's units (outer ring radius 80) and scaled. An outer double ring with 24 runes of inscription
// turning one way; a tick ring and the inner ring turning the other; a faint bone {7/2} under a blood {7/3} that
// brightens toward ember as the core gets busy; an inner ring of 12 runes; an ember core and embers rising from it;
// a blood glow behind. Each node is a rune in a small circle at one of the heptagram's points, joined to the seal by a
// line: a report burns it ember, fading to bone; a node quiet for a minute goes ash and its line breaks.
// Colours come from the theme (ember = accent, blood = identity, bone = text, ash = text toward the ground), so the
// GRIMOIRE preset gives the T-Display's look and any other theme its own. Web (the desktop app) only; elsewhere the
// still circle stands in.
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTheme } from '../ui';
import { mix, rgba } from '../theme/palette';
import { runeCells, sigilAngle, starPath } from './geometry';
import { Circle, Contact } from './kit';
import { useMotion, WEB } from './motion';

const EXTENT = 142; // half the drawing, in seal units: sigils at 128 with radius 11
const SIG_R = 128, BURN_MS = 1200;
// The T-Display's columns: four on the left, then three on the right (seal units).
const COLUMN_AT: [number, number][] = [[-114, -63], [-114, -21], [-114, 21], [-114, 63], [114, -42], [114, 0], [114, 42]];

/** heat 0..1: how hard the node is pulling in data lately (rites/heat.ts); a hotter sigil glows toward ember. */
export type SealNode = { key: string; live: boolean; flareAt?: number; heat?: number };

const pol = (r: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [r * Math.sin(a), -r * Math.cos(a)];
};

/** Rune i as rects, centred on x,y, `s` units a cell. Colour from `fill` (or currentColor). */
function rune(i: number, x: number, y: number, s: number, fill: string, key?: React.Key) {
  return (
    <g key={key} transform={`translate(${(x - 2.5 * s).toFixed(2)} ${(y - 2.5 * s).toFixed(2)}) scale(${s})`}>
      {runeCells(i).map(([cx, cy]) => <rect key={`${cx}.${cy}`} x={cx} y={cy} width={1} height={1} fill={fill} />)}
    </g>
  );
}

const svgBox = { position: 'absolute' as const, left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible' as const };
const VB = `${-EXTENT} ${-EXTENT} ${EXTENT * 2} ${EXTENT * 2}`;

// Ignition (the UMBRAVOX boot screen): an ember glow lights the seal from the outside in. The outer ring, its runes,
// the tick ring, then the star traces itself, then the inner ring and runes, then the core. Times from `ignite.delay`.
const IGN = { outer: 0, runes: 250, ticks: 500, star: 750, starDraw: 700, inner: 1450, core: 1700 };
export const IGNITE_MS = IGN.core + 700;
let ignStyled = false;
function addIgniteStyle() {
  if (ignStyled || typeof document === 'undefined') return;
  ignStyled = true;
  const st = document.createElement('style');
  st.textContent = `@keyframes rune-ign{0%{opacity:0}35%{opacity:1}100%{opacity:.8}}
@keyframes rune-ign-draw{0%{stroke-dashoffset:1;opacity:1}100%{stroke-dashoffset:0;opacity:1}}
@keyframes rune-ign-core{0%{opacity:0;transform:scale(.3)}45%{opacity:1;transform:scale(1.35)}100%{opacity:.9;transform:scale(1)}}`;
  document.head.appendChild(st);
}
/** A layer of the ignition: invisible until its moment, then it flares and settles (still: shown settled). */
const ign = (still: boolean, delay: number, name = 'rune-ign', ms = 600): React.CSSProperties =>
  (still ? { opacity: 0.8 } : { opacity: 0, animation: `${name} ${ms}ms cubic-bezier(.2,.7,.2,1) ${delay}ms both` });

export function Seal({ size, activity = 0, seeking, nodes = [], contacts = [], columns, ignite }: {
  size: number; activity?: number; seeking?: boolean; nodes?: SealNode[]; contacts?: Contact[];
  /** Sigils in two columns either side of the seal (the T-Display's arrangement, for wide spaces), not on the star. */
  columns?: boolean;
  /** Light the seal up from the outer ring inwards, starting `delay` ms after it appears (still: shown lit). */
  ignite?: { delay: number; still: boolean };
}) {
  const t = useTheme();
  const motion = useMotion();
  if (!WEB) return <Circle size={size} faint={seeking} />;
  const live = motion === 'full' && !seeking;
  const act = seeking ? 0 : Math.max(0, Math.min(1, activity));
  const ember = t.acc, bone = t.fg, blood = mix(t.violet, t.bg, 0.3);
  const ash = mix(t.fg, t.bg, 0.72), dim = mix(t.fg, t.bg, 0.55), disc = mix(t.violet, t.bg, 0.82);
  const cBone = seeking ? ash : bone, cDimBone = seeking ? ash : mix(ash, bone, 0.6);
  const cStar = seeking ? ash : mix(ash, blood, 0.43 + act * 0.57);
  const cStar2 = seeking ? ash : mix(t.bg, bone, 0.27);
  const cInner = seeking ? ash : mix(ash, blood, 0.63);
  const cInRune = seeking ? dim : mix(blood, ember, act);
  const now = Date.now();
  const shown = nodes.slice(0, 7);
  if (ignite) addIgniteStyle();
  const ig = (at: number, name?: string, ms?: number) => (ignite ? ign(ignite.still, ignite.delay + at, name, ms) : undefined);
  const glowF = ignite ? 'url(#rune-ign-glow)' : undefined;
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      {/* violet haze, and the blood glow that grows with activity */}
      {seeking ? null : <div style={{ ...svgBox, borderRadius: '50%', background: `radial-gradient(circle at 50% 50%, ${rgba(blood, 0.1 + act * 0.45)} 0%, ${rgba(blood, 0.05 + act * 0.15)} 40%, transparent 62%)` }} />}
      <svg viewBox={VB} style={svgBox}>
        <circle r={80} fill="none" stroke={cBone} strokeWidth={1} />
        <circle r={78} fill="none" stroke={ash} strokeWidth={0.8} />
        <circle r={64} fill="none" stroke={ash} strokeWidth={0.8} />
        <circle r={56} fill="none" stroke={ash} strokeWidth={0.8} />
        <path d={starPath(54, 0, 0, 2)} fill="none" stroke={cStar2} strokeWidth={0.8} />
        <path d={starPath(54, 0, 0, 3)} fill="none" stroke={cStar} strokeWidth={1.1} />
        <circle r={26} fill="none" stroke={cInner} strokeWidth={0.9} />
        {/* access points: sparks inside the star, ember when just heard, cooling to faint bone */}
        {contacts.map((p) => {
          const [x, y] = pol(Math.max(0, Math.min(1, p.r)) * 50, p.a);
          const fresh = p.age < 3;
          return <rect key={p.key} x={x - 0.9} y={y - 0.9} width={1.8} height={1.8} fill={fresh ? ember : bone} opacity={fresh ? 1 : Math.max(0.2, 0.7 - (p.age / 60) * 0.5)} />;
        })}
        {/* node sigils and their lines */}
        {shown.map((n, k) => <Sigil key={n.key} at={columns ? COLUMN_AT[k] : pol(SIG_R, sigilAngle(k))} k={k} n={n} now={now} seeking={!!seeking} bone={bone} ember={ember} ash={ash} disc={disc} />)}
        {/* the ember core */}
        {seeking ? null : <g className={live ? 'rite-candle' : undefined}>
          {act > 0.16 ? <circle r={2 + act * 6.4 + 3} fill="none" stroke={mix(ash, blood, 0.7)} strokeWidth={0.9} /> : null}
          <circle r={2 + act * 6.4} fill={mix(blood, ember, act)} />
        </g>}
        {live ? <Embers n={Math.round(act * 10)} color={ember} /> : null}
        {ignite ? <>
          <defs>
            <filter id="rune-ign-glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="1.6" result="b" />
              <feMerge><feMergeNode in="b" /><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          <g filter={glowF} style={ig(IGN.outer)}>
            <circle r={80} fill="none" stroke={ember} strokeWidth={1.4} />
            <circle r={78} fill="none" stroke={ember} strokeWidth={0.9} />
          </g>
          <g filter={glowF} style={ig(IGN.ticks)}>
            <circle r={64} fill="none" stroke={ember} strokeWidth={0.9} />
            <circle r={56} fill="none" stroke={ember} strokeWidth={0.9} />
          </g>
          <g filter={glowF}>
            <path d={starPath(54, 0, 0, 2)} pathLength={1} strokeDasharray="1 1" fill="none" stroke={ember} strokeWidth={0.9} style={ig(IGN.star, 'rune-ign-draw', IGN.starDraw)} />
            <path d={starPath(54, 0, 0, 3)} pathLength={1} strokeDasharray="1 1" fill="none" stroke={ember} strokeWidth={1.3} style={ig(IGN.star + 150, 'rune-ign-draw', IGN.starDraw)} />
          </g>
          <g filter={glowF} style={ig(IGN.inner)}><circle r={26} fill="none" stroke={ember} strokeWidth={1.1} /></g>
          <g filter={glowF} style={{ ...ig(IGN.core, 'rune-ign-core', 700), transformOrigin: '0px 0px', transformBox: 'view-box' as any }}>
            <circle r={9} fill={ember} />
          </g>
        </> : null}
      </svg>
      {/* the outer inscription turns one way... */}
      <Turning on={live} base={180} rate={180 / (180 - act * 90)}>
        <svg viewBox={VB} style={svgBox}>
          {Array.from({ length: 24 }, (_, i) => { const [x, y] = pol(71, (i * 360) / 24); return rune(i, x, y, 1, seeking ? dim : cBone, i); })}
          {ignite ? <g filter={glowF} style={ig(IGN.runes)}>{Array.from({ length: 24 }, (_, i) => { const [x, y] = pol(71, (i * 360) / 24); return rune(i, x, y, 1, ember, i); })}</g> : null}
        </svg>
      </Turning>
      {/* ...the ticks and the inner runes the other */}
      <Turning on={live} reverse base={240} rate={240 / (240 - act * 120)}>
        <svg viewBox={VB} style={svgBox}>
          {Array.from({ length: 120 }, (_, i) => {
            const long = i % 5 === 0, a = (i * 360) / 120;
            const [x0, y0] = pol(64, a), [x1, y1] = pol(64 - (long ? 6 : 3), a);
            return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke={long ? cDimBone : ash} strokeWidth={0.7} />;
          })}
          {Array.from({ length: 12 }, (_, i) => { const [x, y] = pol(21, (i * 360) / 12); return rune(i + 4, x, y, 0.9, cInRune, i); })}
          {ignite ? <g filter={glowF} style={ig(IGN.inner + 120)}>{Array.from({ length: 12 }, (_, i) => { const [x, y] = pol(21, (i * 360) / 12); return rune(i + 4, x, y, 0.9, ember, i); })}</g> : null}
        </svg>
      </Turning>
    </View>
  );
}

/** One node: a rune in a small circle at heptagram point k, and its line to the seal. A fresh report burns it. */
function Sigil({ at, k, n, now, seeking, bone, ember, ash, disc }: {
  at: [number, number]; k: number; n: SealNode; now: number; seeking: boolean; bone: string; ember: string; ash: string; disc: string;
}) {
  // The line runs from the sigil's edge to the outer ring, along the way to the centre.
  const [sx, sy] = at, len = Math.hypot(sx, sy) || 1, ux = sx / len, uy = sy / len;
  const ax = sx - ux * 11, ay = sy - uy * 11, bx = ux * 80, by = uy * 80;
  const cold = !n.live || seeking;
  const burning = !cold && n.flareAt != null && now - n.flareAt < BURN_MS;
  // Heat: the sigil's resting colour moves from bone toward ember, a glow gathers behind it, its line thickens and
  // sparks run down the line into the seal (CSS at a fixed speed; only their strength follows the heat).
  const heat = cold ? 0 : Math.max(0, Math.min(1, n.heat ?? 0));
  const rest = heat ? mix(bone, ember, Math.min(1, heat * 1.15)) : bone;
  const glow = heat > 0.02 ? (
    <>
      <circle cx={sx} cy={sy} r={11 + heat * 15} fill={ember} opacity={heat * 0.18} />
      <circle cx={sx} cy={sy} r={11 + heat * 9} fill={ember} opacity={heat * 0.3} />
      <circle cx={sx} cy={sy} r={11 + heat * 4} fill={ember} opacity={heat * 0.45} />
      <line className="rite-flow" x1={ax} y1={ay} x2={bx} y2={by} stroke={ember} strokeWidth={1.4 + heat * 1.2} strokeDasharray="2 5.5" opacity={Math.min(1, heat * 1.6)} />
    </>
  ) : null;
  const body = (
    <>
      <line x1={ax} y1={ay} x2={bx} y2={by} stroke="currentColor" strokeWidth={0.9 + heat * 1.6} opacity={cold ? 1 : 0.8} strokeDasharray={!n.live && !seeking ? '3 3' : undefined} />
      <circle cx={sx} cy={sy} r={10} fill={disc} />
      <circle cx={sx} cy={sy} r={11} fill="none" stroke="currentColor" strokeWidth={1} />
      {rune(k * 2, sx, sy, 2, 'currentColor')}
    </>
  );
  if (burning) return <>{glow}<Burn key={n.flareAt} at={n.flareAt!} now={now} ember={ember} bone={rest}>{body}</Burn></>;
  return <>{glow}<g style={{ color: cold ? ash : rest }}>{body}</g></>;
}

/** One burn, for one report: keyed on the report's time, so each report mounts a new one, whose delay (how far into
 * the 1.2 s burn it already is) is fixed then and not moved by later redraws. */
function Burn({ at, now, ember, bone, children }: { at: number; now: number; ember: string; bone: string; children: React.ReactNode }) {
  const [delay] = useState(() => `${-Math.max(0, now - at)}ms`);
  return <g data-flare={at} className="rite-burn" style={{ ['--rite-ember' as any]: ember, ['--rite-bone' as any]: bone, color: bone, animationDelay: delay }}>{children}</g>;
}

/** A turning ring. Its CSS duration never changes (changing it would make a running animation jump); the speed
 * follows activity through the animation's playback rate, which keeps its place. */
function Turning({ on, reverse, base, rate, children }: { on: boolean; reverse?: boolean; base: number; rate: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const a of ref.current?.getAnimations?.() ?? []) a.updatePlaybackRate(rate);
  }, [rate, on]);
  return <div ref={ref} className={on ? (reverse ? 'rite-spin-r' : 'rite-spin') : undefined} style={{ ...svgBox, ['--rite-d' as any]: `${base}s` }}>{children}</div>;
}

/** Embers rising from the core: each starts at a random place and time, fixed when it mounts. */
function Embers({ n, color }: { n: number; color: string }) {
  return <>{Array.from({ length: n }, (_, i) => <Ember key={i} color={color} />)}</>;
}
function Ember({ color }: { color: string }) {
  const [p] = useState(() => ({ x: (Math.random() - 0.5) * 16, delay: `${-Math.round(Math.random() * 2000)}ms` }));
  return <rect className="rite-ember" x={p.x} y={-2} width={1.4} height={1.4} fill={color} style={{ animationDelay: p.delay }} />;
}
