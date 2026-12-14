// Drive > Streets: street coverage (when each street was last driven) and route planning, over the
// street tiles desktop/streets.js keeps (fetched from Overpass, or imported from region files).
// The planned route is shared with Drive > Live, which draws it while you drive. Two kinds: the
// coverage planner's (streets never driven, then the stalest) and a route of your own through stops
// you put on the map. Both come with turn-by-turn steps (nav/directions.tsx).
import type { Step } from '../nav/directions';

export type Bbox = [number, number, number, number]; // south, west, north, east
export type Coverage = {
  tiles: number; missing: string[]; at: number; tooBig?: boolean;
  off: Uint32Array; coords: Float32Array; last: Float64Array; bucket: Uint8Array; cls: Uint8Array; names: string[]; km: number[];
};
export type Plan = {
  line: number[]; totalKm: number; minutes: number; newKm: number; staleKm: number; loop: boolean; start: [number, number];
  legs: { name: string; km: number; kind: number; days: number }[]; missing: string[]; madeAt: number;
  steps?: Step[]; kind?: 'coverage' | 'custom'; stops?: [number, number][]; note?: string | null;
};
export type Planner = 'coverage' | 'custom';
export type Region = { id: string; name: string; parent: string | null; url: string };
export type Job = { state: 'downloading' | 'downloaded' | 'importing' | 'done' | 'paused' | 'error'; name: string; got?: number; total?: number; rate?: number; p?: number; ways?: number; error?: string | null };
export type SavedRegion = { id: string; name: string; bytes?: number; fileBytes?: number; partBytes?: number; downloadedAt?: number; importedAt?: number; ways?: number; tiles?: number };
export type Status = {
  tiles: { bytes: number; files: number }; regions: Record<string, SavedRegion>; osmium: boolean; folder: string;
  jobs: Record<string, Job>; fetching: Fetching | null;
};
export type Fetching = { done: number; total: number; bytes: number; error: string | null };
export type Estimate = { tiles: number; missing: number; bytes: number; tooBig: boolean; max: number };
export type PlanOpts = { mode: 'min' | 'km'; budget: number; freshDays: number; loop: boolean; highways: boolean };

export type StreetsState = {
  status: Status | null; catalog: Region[] | null; catalogError?: string;
  sizes: Record<string, { bytes: number; modified: number } | 'error'>;
  view: { bbox: Bbox; zoom: number } | null;
  coverage: Coverage | null; covLoading: boolean; covError?: string;
  estimate: Estimate | null; lastFetch: (Fetching & { error: string | null }) | null;
  start: [number, number] | null; opts: PlanOpts;
  plan: Plan | null; planning: boolean; planError?: string; planMissing?: string[];
  onLive: boolean; planner: Planner; stops: [number, number][];
};

// Day buckets of coverage (streets/worker.js): fresh to stale, then never driven.
export const BUCKETS = [
  { label: 'Under 30 days', color: '#C8FF2E' },
  { label: '30 to 90 days', color: '#e6f03c' },
  { label: '90 to 180 days', color: '#ffb020' },
  { label: '180 days to a year', color: '#ff6a1a' },
  { label: 'Over a year', color: '#ff246e' },
  { label: 'Never driven', color: '#7f8aa3' },
] as const;
export const PLAN_COLOR = '#00e5ff';
export const MIN_ZOOM = 12;

type Api = {
  streetsStatus(): Promise<Status>; streetsCatalog(): Promise<Region[]>; streetsSize(id: string): Promise<{ bytes: number; modified: number }>;
  streetsDownload(id: string): Promise<boolean>; streetsPause(id: string): Promise<boolean>; streetsImport(id: string): Promise<boolean>;
  streetsDeleteFile(id: string): Promise<Status>; streetsForget(id: string): Promise<Status>;
  streetsEstimate(b: Bbox): Promise<Estimate>; streetsFetch(b: Bbox, refresh?: boolean): Promise<boolean>; streetsFetchStop(): Promise<boolean>;
  streetsCoverage(b: Bbox): Promise<Coverage>; streetsPlan(o: any): Promise<any>; streetsRouteVia(points: [number, number][]): Promise<any>; streetsGpx(p: Plan): Promise<string | null>; streetsOpen(): Promise<boolean>;
  onStreetsEvent(cb: (m: any) => void): () => void;
};
const api = (): Api | undefined => (typeof window !== 'undefined' && (window as any).runeDesktop?.streetsStatus ? (window as any).runeDesktop : undefined);
export const streetsSupported = () => !!api();

const LS = 'rune.streets';
function saved(): Partial<StreetsState> {
  try { const j = JSON.parse(localStorage.getItem(LS) || '{}'); return { opts: j.opts, start: j.start, plan: j.plan, onLive: j.onLive, view: j.view, planner: j.planner, stops: j.stops }; } catch { return {}; }
}
const DEFAULT_OPTS: PlanOpts = { mode: 'min', budget: 45, freshDays: 30, loop: true, highways: false };
const s0 = saved();
let state: StreetsState = {
  status: null, catalog: null, sizes: {}, view: s0.view ?? null, coverage: null, covLoading: false, estimate: null, lastFetch: null,
  start: s0.start ?? null, opts: { ...DEFAULT_OPTS, ...(s0.opts ?? {}) }, plan: s0.plan ?? null, planning: false, onLive: s0.onLive ?? true,
  planner: s0.planner === 'custom' ? 'custom' : 'coverage', stops: Array.isArray(s0.stops) ? s0.stops : [],
};
const listeners = new Set<(s: StreetsState) => void>();
function set(p: Partial<StreetsState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l(state));
  if ('opts' in p || 'start' in p || 'plan' in p || 'onLive' in p || 'view' in p || 'planner' in p || 'stops' in p) {
    try { localStorage.setItem(LS, JSON.stringify({ opts: state.opts, start: state.start, plan: state.plan, onLive: state.onLive, view: state.view, planner: state.planner, stops: state.stops })); } catch { /* full */ }
  }
}
export const getStreets = () => state;
export function subscribeStreets(cb: (s: StreetsState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

let wired = false;
function wire() {
  const a = api();
  if (wired || !a) return;
  wired = true;
  a.onStreetsEvent((m) => {
    if (m.t === 'job' && state.status) {
      const jobs = { ...state.status.jobs };
      if (m.job) jobs[m.id] = m.job; else delete jobs[m.id];
      set({ status: { ...state.status, jobs } });
      if (m.job && ['done', 'downloaded', 'error', 'paused'].includes(m.job.state)) { refreshStatus(); if (m.job.state === 'done') refreshCoverage(true); }
    } else if (m.t === 'fetch') {
      if (state.status) set({ status: { ...state.status, fetching: m.fetch } });
      if (!m.fetch) { set({ lastFetch: m.last ?? null }); refreshStatus(); refreshCoverage(true); refreshEstimate(); }
    }
  });
}

export async function refreshStatus() {
  const a = api(); if (!a) return;
  wire();
  try { set({ status: await a.streetsStatus() }); } catch { /* keep the last */ }
}

export async function loadCatalog() {
  const a = api(); if (!a || state.catalog) return;
  try { set({ catalog: await a.streetsCatalog(), catalogError: undefined }); } catch (e: any) { set({ catalogError: String(e?.message ?? e) }); }
}

// Sizes: one HEAD request each, a few at a time, only for the regions on screen.
const sizeQueue: string[] = [];
let sizing = 0;
export function wantSizes(ids: string[]) {
  for (const id of ids) if (!(id in state.sizes) && !sizeQueue.includes(id)) sizeQueue.push(id);
  pump();
}
function pump() {
  const a = api(); if (!a) return;
  while (sizing < 4 && sizeQueue.length) {
    const id = sizeQueue.shift()!;
    sizing++;
    a.streetsSize(id).then((v) => set({ sizes: { ...state.sizes, [id]: v } }), () => set({ sizes: { ...state.sizes, [id]: 'error' } }))
      .finally(() => { sizing--; pump(); });
  }
}

export const download = (id: string) => { api()?.streetsDownload(id); };
export const pause = (id: string) => { api()?.streetsPause(id); };
export const importRegion = (id: string) => { api()?.streetsImport(id); };
export async function deleteFile(id: string) { const a = api(); if (a) set({ status: await a.streetsDeleteFile(id) }); }
export async function forget(id: string) { const a = api(); if (a) set({ status: await a.streetsForget(id) }); }
export const openFolder = () => { api()?.streetsOpen(); };

// ---------- the view ----------

let viewTimer: any = null;
export function setView(bbox: Bbox, zoom: number) {
  set({ view: { bbox, zoom } });
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => { refreshCoverage(false); refreshEstimate(); }, 350);
}

let covSeq = 0;
export async function refreshCoverage(force: boolean) {
  const a = api(); const v = state.view;
  if (!a || !v) return;
  if (v.zoom < MIN_ZOOM) { set({ coverage: null, covError: undefined, covLoading: false }); return; }
  const my = ++covSeq;
  set({ covLoading: true });
  try {
    const c = await a.streetsCoverage(v.bbox);
    if (my !== covSeq) return;
    set({ coverage: c.tooBig ? null : c, covLoading: false, covError: c.tooBig ? 'Zoom in to see street coverage.' : undefined });
  } catch (e: any) { if (my === covSeq) set({ covLoading: false, covError: String(e?.message ?? e) }); }
  void force;
}

export async function refreshEstimate() {
  const a = api(); const v = state.view;
  if (!a || !v) return;
  try { set({ estimate: await a.streetsEstimate(v.bbox) }); } catch { /* leave it */ }
}

export function fetchHere(refresh = false) { const v = state.view; if (v) { set({ lastFetch: null }); api()?.streetsFetch(v.bbox, refresh); } }
export const stopFetch = () => { api()?.streetsFetchStop(); };

// ---------- planning ----------

export const setStart = (p: [number, number] | null) => set({ start: p });
export const setOpts = (p: Partial<PlanOpts>) => set({ opts: { ...state.opts, ...p } });
export const setOnLive = (v: boolean) => set({ onLive: v });
export const clearPlan = () => set({ plan: null, planError: undefined, planMissing: undefined });

export async function makePlan(allowMissing = false) {
  const a = api(); if (!a) return;
  if (!state.start) { set({ planError: 'Pick a start first: your GPS position or a point on the map.' }); return; }
  set({ planning: true, planError: undefined, planMissing: undefined });
  try {
    const r = await a.streetsPlan({ ...state.opts, start: state.start, allowMissing });
    if (r.missing && !r.line) set({ planning: false, planMissing: r.missing });
    else if (r.error) set({ planning: false, planError: r.error });
    else if (!r.line || r.line.length < 4) set({ planning: false, planError: 'Nothing to drive within that budget: every street near the start is fresh. Try a bigger budget or a shorter "fresh" time.' });
    else set({ planning: false, plan: { ...r, kind: 'coverage', madeAt: Date.now() } });
  } catch (e: any) { set({ planning: false, planError: String(e?.message ?? e) }); }
}

// ---------- a route of your own ----------

export const setPlanner = (p: Planner) => set({ planner: p, planError: undefined, planMissing: undefined });
export const addStop = (p: [number, number]) => set({ stops: [...state.stops, p] });
export const removeStop = (i: number) => set({ stops: state.stops.filter((_, j) => j !== i) });
export const moveStop = (i: number, by: -1 | 1) => {
  const j = i + by; if (j < 0 || j >= state.stops.length) return;
  const st = [...state.stops]; [st[i], st[j]] = [st[j], st[i]]; set({ stops: st });
};
export const clearStops = () => set({ stops: [] });
/** Your GPS position as the first stop (or in place of it, if the first stop was also GPS). */
export function stopAtGps(f: { lat: number; lon: number } | null) {
  if (!f) return false;
  set({ stops: [[f.lat, f.lon], ...state.stops] });
  return true;
}

/** Route through the stops in order, over the streets (fetching tiles the route needs). */
export async function makeCustom() {
  const a = api(); if (!a) return;
  if (state.stops.length < 2) { set({ planError: 'Put at least two stops on the map.' }); return; }
  set({ planning: true, planError: undefined, planMissing: undefined });
  try {
    const r = await a.streetsRouteVia(state.stops);
    if (r?.far || r?.error || !r?.line) set({ planning: false, planError: [r?.error || 'No route between those stops.', r?.fetchError].filter(Boolean).join(' ') });
    else set({ planning: false, plan: {
      line: r.line, steps: r.steps ?? [], totalKm: r.km, minutes: r.minutes, newKm: 0, staleKm: 0, loop: false, start: state.stops[0], legs: [],
      missing: r.missing ?? [], kind: 'custom', stops: r.stops ?? state.stops, note: r.fetchError ?? null, madeAt: Date.now(),
    } });
  } catch (e: any) { set({ planning: false, planError: String(e?.message ?? e) }); }
}

/** Fetch the tiles a plan needs (from Overpass) and plan again once they are in. */
export async function fetchForPlan() {
  const a = api(); const m = state.planMissing; if (!a || !m?.length) return;
  let s = 90, w = 180, n = -90, e = -180;
  for (const k of m) { const [y, x] = k.split('_').map(Number); s = Math.min(s, y / 10); w = Math.min(w, x / 10); n = Math.max(n, (y + 1) / 10 - 1e-6); e = Math.max(e, (x + 1) / 10 - 1e-6); }
  set({ planMissing: undefined, lastFetch: null });
  await a.streetsFetch([s, w, n, e]);
  const off = subscribeStreets((st) => {
    if (st.status && !st.status.fetching && st.lastFetch) { off(); if (!st.lastFetch.error) makePlan(); }
  });
}

export async function exportGpx(): Promise<string | null> {
  const a = api(); const p = state.plan;
  if (!a || !p) return null;
  return a.streetsGpx(p);
}

// ---------- formatting ----------

export const bytesText = (b?: number) => (b == null || !Number.isFinite(b) ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(0)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
export const daysText = (last: number) => {
  if (!last) return 'never driven';
  const d = Math.floor((Date.now() - last) / 86400000);
  return d === 0 ? 'driven today' : d === 1 ? '1 day since last driven' : `${d} days since last driven`;
};
