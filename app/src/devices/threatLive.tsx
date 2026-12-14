// The threat card, live: THREAT ENCOUNTERED, then PRTCL AVICIDE_RDY (devices/debrief.tsx, Threat)
// the moment a Flock camera is picked up, from either source:
//   - a sighting whose Wi-Fi name, MAC prefix or Bluetooth name matches the Flock signatures
//     (osint/suspicious.ts), from any board, with or without a GPS fix;
//   - a Biscuit's own Flock detection (DATA:FLOCK lines, counted in bcount.flock), which also sees
//     adverts that carry no name.
// One card per new Flock device, at most one a minute, never over a breakdown. It plays for 3.7 s
// with its sounds (Drive cue switch) and goes; any key or a click dismisses it sooner.
import React, { useEffect, useRef, useState } from 'react';
import { subscribeLink } from '../boards/link';
import { onSighting } from '../map/captures';
import { matchBle, matchWifi } from '../osint/suspicious';
import { THREAT_EV, THREAT_MS, Threat, debriefOpen } from './debrief';
import { audioLatencyMs, playSfx, primeAudio } from '../sound';

const COOLDOWN_MS = 60000;
const found = new Set<string>(); // Flock devices this session
let lastCard = 0;
let show: { id: number; n: number } | null = null;
const listeners = new Set<(s: typeof show) => void>();
const publish = (s: typeof show) => { show = s; listeners.forEach((l) => l(s)); };

function flockFound(key: string) {
  if (found.has(key)) return;
  found.add(key);
  const now = Date.now();
  if (show || debriefOpen() || now - lastCard < COOLDOWN_MS) return;
  lastCard = now;
  publish({ id: now, n: found.size });
}

let started = false;
/** Watch sightings and Biscuit detections for Flock cameras. Called once by the HUD. */
export function startThreatWatch() {
  if (started || typeof window === 'undefined') return;
  started = true;
  // Each (device, name) is matched once; the answer is remembered.
  let checked = new Map<string, boolean>();
  onSighting((k, id, label) => {
    const key = `${k}|${id}|${label}`;
    if (checked.has(key)) return;
    if (checked.size > 60000) checked = new Map();
    const h = k === 'wifi' ? matchWifi(id, label) : matchBle(label);
    const flock = h?.type === 'flock';
    checked.set(key, flock);
    if (flock) flockFound(`${k}|${id.toUpperCase()}`);
  });
  // A Biscuit's count only says another detection happened, not of which camera: each one counts as new.
  const last: Record<string, number> = {};
  subscribeLink((lk) => {
    for (const b of Object.values(lk.boards)) {
      const n = b.bcount?.flock;
      if (n == null) continue;
      const p = last[b.address];
      last[b.address] = n;
      if (p != null && n > p) flockFound(`biscuit|${b.address}|${n}`);
    }
  });
}

export function ThreatHost() {
  const [s, setS] = useState(show);
  useEffect(() => { listeners.add(setS); setS(show); return () => { listeners.delete(setS); }; }, []);
  return s ? <LiveCard key={s.id} n={s.n} onDone={() => publish(null)} /> : null;
}

function LiveCard({ n, onDone }: { n: number; onDone: () => void }) {
  const [e, setE] = useState(0);
  const done = useRef(onDone); done.current = onDone;
  useEffect(() => {
    primeAudio();
    const t0 = performance.now();
    let i = 0, raf = 0, last = 0;
    const loop = (now: number) => {
      const el = now - t0;
      while (i < THREAT_EV.length && THREAT_EV[i][0] <= el) playSfx(THREAT_EV[i++][1]);
      const v = el - audioLatencyMs(); // the picture waits out the speaker's latency
      if (v >= THREAT_MS) { done.current(); return; }
      if (now - last > 30) { last = now; setE(Math.max(0, v)); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const key = (ev: KeyboardEvent) => { ev.preventDefault(); ev.stopPropagation(); done.current(); };
    window.addEventListener('keydown', key, true);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', key, true); };
  }, []);
  return React.createElement('div', {
    onClick: () => done.current(), role: 'alert', 'aria-label': `Threat encountered: Flock camera. Avicide ready.`,
    style: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 105, background: 'rgba(6,6,8,0.92)', overflow: 'hidden', userSelect: 'none' },
  }, <Threat e={e} n={n} />);
}
