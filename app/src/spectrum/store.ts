// SIGINT > Spectrum: the desktop's RTL-SDR waterfall and tuner (desktop/spectrum.js), shared by the page.
import { useEffect, useState } from 'react';

export type Mode = 'wfm' | 'nfm' | 'am' | 'usb' | 'lsb';
export type Saved = { name: string; hz: number; mode: Mode };
export type SpecCfg = { center: number; offset: number; mode: Mode; gain: number; ppm: number; vol: number; squelch: number | null; listen: boolean; saved: Saved[] };
export type SpecState = { running: boolean; starting: boolean; tuner: string | null; error: string | null; span: number; cfg: SpecCfg };
export type Row = { t: 'row'; row: Uint8Array; center: number; rate: number };
type Bridge = {
  state(): Promise<SpecState | null>; run(on: boolean): Promise<SpecState>; set(p: Partial<SpecCfg>): Promise<SpecState>;
  onEvent(cb: (m: any) => void): () => void;
};
export const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeSpectrum : undefined);

let st: SpecState | null = null;
let level: number | null = null;
const listeners = new Set<() => void>();
const rowListeners = new Set<(r: Row) => void>();
let hooked = false;
function hook() {
  const b = bridge();
  if (hooked || !b) return;
  hooked = true;
  b.state().then((s) => { if (s) { st = s; listeners.forEach((l) => l()); } });
  b.onEvent((m) => {
    if (m.t === 'row') rowListeners.forEach((l) => l(m));
    else if (m.t === 'state') { st = m.state; if (!st?.running) level = null; listeners.forEach((l) => l()); }
    else if (m.t === 'level') { level = m.db; listeners.forEach((l) => l()); }
  });
}

export function useSpectrum(): { s: SpecState | null; level: number | null } {
  const [, bump] = useState(0);
  useEffect(() => { hook(); const l = () => bump((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return { s: st, level };
}
export function onRow(cb: (r: Row) => void) { hook(); rowListeners.add(cb); return () => { rowListeners.delete(cb); }; }
export const runSpectrum = (on: boolean) => bridge()?.run(on);
export const setSpectrum = (p: Partial<SpecCfg>) => bridge()?.set(p);
