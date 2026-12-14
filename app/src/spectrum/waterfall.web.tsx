// SIGINT > Spectrum (desktop): the live spectrum trace over a scrolling waterfall, 1024 bins across
// the dongle's 1.024 MHz. Click (or tap) to tune there; the wheel steps the tuned frequency. The
// colours follow the noise floor, so weak signals show without setting levels by hand.
// Look: acid-graphic sci-fi instrument. Void black, acid green, hot magenta and cyan; hairline
// frames with corner brackets, micro labels, scanlines, a glowing trace with peak hold, and a
// crosshair tag on the tuned frequency.
import React, { useEffect, useRef, useState } from 'react';
import { MONO, MONO_MED } from '../ui';
import { onRow } from './store';
import type { WaterfallProps } from './waterfall';

export type { WaterfallProps } from './waterfall';

const BINS = 1024;
const ROWS = 360;              // waterfall history: 18 s at 20 rows a second
const RANGE_DB = 50;           // colour range above the noise floor

const ACID = '#c6ff00';
const MAGENTA = '#ff2a6d';
const CYAN = '#00e5ff';
const BONE = '#e9ecdf';
const DIM = 'rgba(233,236,223,0.45)';
const HAIR = 'rgba(198,255,0,0.22)';

// Void → violet → cyan → acid → white: cold noise, hot signals.
const STOPS: [number, number, number, number][] = [[0, 2, 2, 6], [0.18, 24, 6, 48], [0.36, 70, 10, 120], [0.52, 0, 150, 210], [0.66, 0, 229, 255], [0.8, 198, 255, 0], [0.92, 255, 240, 120], [1, 255, 255, 255]];
const PALETTE = (() => {
  const p = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0; while (k < STOPS.length - 2 && x > STOPS[k + 1][0]) k++;
    const [x0, r0, g0, b0] = STOPS[k], [x1, r1, g1, b1] = STOPS[k + 1];
    const f = (x - x0) / (x1 - x0 || 1);
    p[i * 3] = r0 + (r1 - r0) * f; p[i * 3 + 1] = g0 + (g1 - g0) * f; p[i * 3 + 2] = b0 + (b1 - b0) * f;
  }
  return p;
})();

const fmtMHz = (hz: number, d = 3) => (hz / 1e6).toFixed(d).padStart(d + 4, '0');

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `@keyframes wfBlink{0%,60%{opacity:1}61%,100%{opacity:.25}}
@keyframes wfScan{from{transform:translateY(-100%)}to{transform:translateY(100%)}}`;
  document.head.appendChild(s);
}

// L-shaped corner brackets around a frame.
function Brackets({ color = ACID, size = 12, inset = -1 }: { color?: string; size?: number; inset?: number }) {
  const b = (pos: React.CSSProperties, sides: React.CSSProperties) => <div style={{ position: 'absolute', width: size, height: size, pointerEvents: 'none', ...pos, ...sides }} />;
  const line = `2px solid ${color}`;
  return (
    <>
      {b({ top: inset, left: inset }, { borderTop: line, borderLeft: line })}
      {b({ top: inset, right: inset }, { borderTop: line, borderRight: line })}
      {b({ bottom: inset, left: inset }, { borderBottom: line, borderLeft: line })}
      {b({ bottom: inset, right: inset }, { borderBottom: line, borderRight: line })}
    </>
  );
}

const micro: React.CSSProperties = { fontFamily: MONO, fontSize: 9, letterSpacing: 1.6, textTransform: 'uppercase', color: DIM, whiteSpace: 'nowrap', pointerEvents: 'none' };

export function Waterfall({ center, span, offset, bw, side, step, onTune, onStep }: WaterfallProps) {
  const specRef = useRef<HTMLCanvasElement>(null);
  const fallRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [live, setLive] = useState(false);
  const [stat, setStat] = useState<{ floor: number; peak: number; peakHz: number } | null>(null);
  const floor = useRef<number | null>(null);
  const smooth = useRef<Float32Array | null>(null);
  const hold = useRef<Float32Array | null>(null);
  const lastCenter = useRef(center);
  addStyle();

  useEffect(() => {
    const fall = fallRef.current, spec = specRef.current;
    if (!fall || !spec) return;
    const fctx = fall.getContext('2d')!, sctx = spec.getContext('2d')!;
    fctx.fillStyle = '#020206'; fctx.fillRect(0, 0, BINS, ROWS);
    const line = fctx.createImageData(BINS, 1);
    let stale: ReturnType<typeof setTimeout> | undefined;
    let n = 0;
    const off = onRow((r) => {
      setLive(true); clearTimeout(stale); stale = setTimeout(() => setLive(false), 1500);
      const db = new Float32Array(BINS);
      for (let i = 0; i < BINS; i++) db[i] = r.row[i] / 2 - 125;
      // Noise floor: the 30th percentile of the row, eased so the colours don't flicker.
      const sorted = Float32Array.from(db).sort();
      const f = sorted[Math.floor(BINS * 0.3)];
      const moved = r.center !== lastCenter.current;
      floor.current = floor.current == null || moved ? f : floor.current + (f - floor.current) * 0.05;
      lastCenter.current = r.center;
      const lo = floor.current - 4;
      // Waterfall: scroll down one row, draw the new one on top. Every 20th row a faint time tick.
      fctx.drawImage(fall, 0, 0, BINS, ROWS - 1, 0, 1, BINS, ROWS - 1);
      const tick = ++n % 20 === 0;
      for (let i = 0; i < BINS; i++) {
        const v = Math.max(0, Math.min(255, Math.round(((db[i] - lo) / RANGE_DB) * 255)));
        let R = PALETTE[v * 3], G = PALETTE[v * 3 + 1], B = PALETTE[v * 3 + 2];
        if (tick && i % 4 < 2) { R = Math.max(R, 40); G = Math.max(G, 55); B = Math.max(B, 10); }
        line.data[i * 4] = R; line.data[i * 4 + 1] = G; line.data[i * 4 + 2] = B; line.data[i * 4 + 3] = 255;
      }
      fctx.putImageData(line, 0, 0);

      // Trace: smoothed over time, with a slowly falling peak hold.
      if (!smooth.current || moved) { smooth.current = Float32Array.from(db); hold.current = Float32Array.from(db); }
      const s = smooth.current, h = hold.current!;
      let pk = -999, pki = 0;
      for (let i = 0; i < BINS; i++) {
        s[i] += (db[i] - s[i]) * 0.35;
        h[i] = Math.max(s[i], h[i] - 0.15);
        if (s[i] > pk) { pk = s[i]; pki = i; }
      }
      if (n % 5 === 0) setStat({ floor: floor.current, peak: pk, peakHz: r.center + (pki / BINS - 0.5) * r.rate });
      const H = spec.height;
      const y = (v: number) => H - 4 - Math.max(0, Math.min(H - 8, ((v - lo) / (RANGE_DB + 10)) * (H - 8)));
      sctx.clearRect(0, 0, BINS, H);
      // Level grid: dashed hairlines every 10 dB.
      sctx.save(); sctx.setLineDash([2, 6]); sctx.strokeStyle = 'rgba(198,255,0,0.12)'; sctx.lineWidth = 1;
      for (let g = 10; g < RANGE_DB + 10; g += 10) { const gy = Math.round(y(lo + g)) + 0.5; sctx.beginPath(); sctx.moveTo(0, gy); sctx.lineTo(BINS, gy); sctx.stroke(); }
      sctx.restore();
      // Filled area under the trace.
      const grad = sctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, 'rgba(198,255,0,0.35)'); grad.addColorStop(1, 'rgba(198,255,0,0)');
      sctx.beginPath(); sctx.moveTo(0, H);
      for (let i = 0; i < BINS; i++) sctx.lineTo(i, y(s[i]));
      sctx.lineTo(BINS, H); sctx.closePath(); sctx.fillStyle = grad; sctx.fill();
      // Peak hold: magenta dots.
      sctx.fillStyle = 'rgba(255,42,109,0.75)';
      for (let i = 0; i < BINS; i += 3) sctx.fillRect(i, y(h[i]) - 1, 2, 2);
      // The trace, with glow.
      sctx.save(); sctx.shadowColor = ACID; sctx.shadowBlur = 8;
      sctx.beginPath();
      for (let i = 0; i < BINS; i++) (i ? sctx.lineTo(i, y(s[i])) : sctx.moveTo(i, y(s[i])));
      sctx.strokeStyle = ACID; sctx.lineWidth = 1.4; sctx.stroke();
      sctx.restore();
      // Peak marker: a small cyan diamond.
      const px = pki, py = y(pk) - 7;
      sctx.fillStyle = CYAN; sctx.beginPath(); sctx.moveTo(px, py - 4); sctx.lineTo(px + 4, py); sctx.lineTo(px, py + 4); sctx.lineTo(px - 4, py); sctx.closePath(); sctx.fill();
    });
    return () => { off(); clearTimeout(stale); };
  }, []);

  // The wheel steps the tuned frequency (a non-passive listener, so the window does not scroll too).
  const stepRef = useRef(onStep); stepRef.current = onStep;
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => { e.preventDefault(); stepRef.current(e.deltaY > 0 ? -1 : 1); };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);

  // Pointer position → offset from the centre frequency.
  const offsetAt = (clientX: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    return ((clientX - r.left) / r.width - 0.5) * span;
  };
  const pct = (o: number) => `${(o / span + 0.5) * 100}%`;
  const bandLeft = offset - (side > 0 ? 0 : side < 0 ? bw : bw / 2);
  const tunedRight = offset / span > 0.3;     // put the tag on the side with room

  // Axis: majors every 100 kHz with labels, minors every 20 kHz.
  const majors: number[] = [], minors: number[] = [];
  for (let f = Math.ceil((center - span / 2) / 20e3) * 20e3; f <= center + span / 2; f += 20e3) (Math.round(f / 20e3) % 5 === 0 ? majors : minors).push(f);

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, userSelect: 'none', gap: 4 }}>
      {/* Header strip: hazard stripes, the instrument's name, and live readouts. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 18 }}>
        <div style={{ width: 46, height: 10, background: `repeating-linear-gradient(-45deg, ${ACID} 0 4px, transparent 4px 8px)` }} />
        <span style={{ ...micro, color: ACID, fontFamily: MONO_MED }}>RX // SPECTRUM</span>
        <span style={{ ...micro, color: live ? ACID : MAGENTA, animation: live ? 'wfBlink 1.2s steps(1) infinite' : undefined }}>{live ? '● LIVE' : '○ NO SIGNAL'}</span>
        <div style={{ flex: 1, height: 1, background: HAIR }} />
        {stat ? <span style={micro}>FLOOR <b style={{ color: BONE, fontWeight: 400 }}>{stat.floor.toFixed(0)} dB</b></span> : null}
        {stat ? <span style={micro}>PEAK <b style={{ color: CYAN, fontWeight: 400 }}>{fmtMHz(stat.peakHz, 3)}</b> <b style={{ color: BONE, fontWeight: 400 }}>{stat.peak.toFixed(0)} dB</b></span> : null}
        <span style={micro}>BW <b style={{ color: BONE, fontWeight: 400 }}>{(span / 1e6).toFixed(3)} MHz</b></span>
      </div>

      <div
        ref={boxRef}
        style={{ position: 'relative', flex: 1, minHeight: 120, display: 'flex', flexDirection: 'column', cursor: 'crosshair', border: `1px solid ${HAIR}`, background: '#020206' }}
        onClick={(e) => onTune(Math.round(offsetAt(e.clientX) / step) * step)}
        onMouseMove={(e) => setHover(offsetAt(e.clientX))}
        onMouseLeave={() => setHover(null)}
      >
        <canvas ref={specRef} width={BINS} height={120} style={{ width: '100%', height: '30%', minHeight: 64, display: 'block' }} />
        {/* Divider between trace and waterfall: a hairline with ticks. */}
        <div style={{ height: 6, position: 'relative', background: `repeating-linear-gradient(90deg, ${HAIR} 0 1px, transparent 1px 2%)`, borderTop: `1px solid ${HAIR}`, borderBottom: `1px solid ${HAIR}` }} />
        <canvas ref={fallRef} width={BINS} height={ROWS} style={{ width: '100%', flex: 1, minHeight: 0, display: 'block' }} />

        {/* Faint vertical grid every 100 kHz. */}
        {majors.map((f) => <div key={`g${f}`} style={{ position: 'absolute', top: 0, bottom: 0, left: pct(f - center), width: 1, background: 'rgba(198,255,0,0.07)', pointerEvents: 'none' }} />)}
        {/* Scanlines and a slow sweep. */}
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'repeating-linear-gradient(0deg, rgba(0,0,0,0.22) 0 1px, transparent 1px 3px)' }} />
        <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
          <div style={{ position: 'absolute', left: 0, right: 0, height: '35%', background: 'linear-gradient(180deg, transparent, rgba(198,255,0,0.05), transparent)', animation: 'wfScan 6s linear infinite' }} />
        </div>

        {/* The listened band, and the tuned frequency as a crosshair with a tag. */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: pct(bandLeft), width: `${(bw / span) * 100}%`, minWidth: 2, pointerEvents: 'none',
          background: `repeating-linear-gradient(-45deg, rgba(255,42,109,0.16) 0 3px, rgba(255,42,109,0.05) 3px 7px)`, borderLeft: `1px dashed ${MAGENTA}`, borderRight: `1px dashed ${MAGENTA}` }} />
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: pct(offset), width: 1, background: MAGENTA, boxShadow: `0 0 6px ${MAGENTA}`, pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', top: '30%', left: pct(offset), transform: `translate(${tunedRight ? 'calc(-100% - 6px)' : '6px'}, -50%)`, pointerEvents: 'none',
          display: 'flex', alignItems: 'stretch', fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1 }}>
          <span style={{ background: MAGENTA, color: '#000', padding: '1px 5px' }}>RX</span>
          <span style={{ background: 'rgba(2,2,6,0.85)', color: BONE, padding: '1px 6px', border: `1px solid ${MAGENTA}` }}>{fmtMHz(center + offset, 4)}</span>
        </div>

        {hover != null ? (
          <>
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: pct(hover), width: 1, background: 'rgba(0,229,255,0.55)', pointerEvents: 'none' }} />
            <div style={{ position: 'absolute', top: 4, left: pct(hover), transform: 'translateX(-50%)', pointerEvents: 'none', fontFamily: MONO, fontSize: 10, letterSpacing: 1, color: '#000', background: CYAN, padding: '1px 5px' }}>{fmtMHz(center + hover, 4)}</div>
          </>
        ) : null}

        {!live ? (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, pointerEvents: 'none' }}>
            <div style={{ width: 120, height: 8, background: `repeating-linear-gradient(-45deg, ${MAGENTA} 0 4px, transparent 4px 8px)` }} />
            <span style={{ ...micro, fontSize: 11, color: BONE }}>RECEIVER OFFLINE</span>
            <span style={micro}>START THE RADIO TO OPEN THE WATERFALL</span>
          </div>
        ) : null}
        <Brackets />
      </div>

      {/* Frequency axis. */}
      <div style={{ position: 'relative', height: 20 }}>
        {minors.map((f) => <div key={`m${f}`} style={{ position: 'absolute', top: 0, left: pct(f - center), width: 1, height: 3, background: HAIR }} />)}
        {majors.map((f) => (
          <React.Fragment key={`M${f}`}>
            <div style={{ position: 'absolute', top: 0, left: pct(f - center), width: 1, height: 6, background: ACID }} />
            <div style={{ ...micro, position: 'absolute', top: 7, left: pct(f - center), transform: 'translateX(-50%)', color: Math.abs(f - center) < 1 ? ACID : DIM }}>{fmtMHz(f, 1)}</div>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}
