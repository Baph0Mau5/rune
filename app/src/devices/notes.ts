// Notes the user keeps per device (antenna, firmware, free comments), saved on this PC in
// ~/Documents/Rune/devices/notes.json. Keyed by the board's own ID so a board keeps its notes
// whichever link it comes in on (Bluetooth, USB or through a Flipper).
import type { BoardLive } from '../boards/types';

export type DeviceNotes = { antenna: string; firmware: string; comments: string };
export type DeviceEntry = DeviceNotes & { name: string; kind: string; board: string; fw: string; seen: number };
export type NotesState = { loaded: boolean; devices: Record<string, DeviceEntry>; error?: string };

const files = (): { notesLoad(): Promise<string | null>; notesSave(t: string): Promise<void> } | undefined =>
  (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

/** The stable key for a device, or null until it has said who it is. */
export function deviceKey(b: BoardLive): string | null {
  if (b.info?.id) return `${b.kind === 'dragon' ? 'dragon' : 'sigil'}:${b.info.id.toUpperCase()}`;
  if (b.kind === 'biscuit') return `biscuit:${b.address.replace(/:/g, '').slice(-6).toUpperCase()}`;
  return null;
}

/** What the device itself reports as its firmware. */
export const reportedFw = (b: BoardLive) => b.info?.fw ?? b.bfw ?? '';
export const boardModel = (b: BoardLive) => (b.info ? `${b.info.board} (${b.info.chip})` : b.kind === 'biscuit' ? (b.bmodel ?? 'Biscuit') : '');

let state: NotesState = { loaded: false, devices: {} };
const listeners = new Set<(s: NotesState) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getNotes = () => state;
export function subscribeNotes(cb: (s: NotesState) => void) { listeners.add(cb); cb(state); load(); return () => { listeners.delete(cb); }; }

let loading = false;
export const loadNotes = () => load();
async function load() {
  const f = files();
  if (state.loaded || loading || !f) return;
  loading = true;
  try {
    const text = await f.notesLoad();
    const j = text ? JSON.parse(text) : {};
    state = { loaded: true, devices: { ...(j.devices ?? {}), ...state.devices } };
  } catch (e: any) { state = { ...state, loaded: true, error: `Could not read the notes file: ${e?.message ?? e}` }; }
  loading = false;
  notify();
}

let timer: ReturnType<typeof setTimeout> | null = null;
function save() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    timer = null;
    try { await files()?.notesSave(JSON.stringify({ version: 1, devices: state.devices }, null, 2)); if (state.error) { state = { ...state, error: undefined }; notify(); } }
    catch (e: any) { state = { ...state, error: `Could not save notes: ${e?.message ?? e}` }; notify(); }
  }, 600);
}

const blank = (): DeviceEntry => ({ antenna: '', firmware: '', comments: '', name: '', kind: '', board: '', fw: '', seen: 0 });

/** Edit the notes for one device. */
export function setNotes(key: string, p: Partial<DeviceNotes>) {
  const cur = state.devices[key] ?? blank();
  state = { ...state, devices: { ...state.devices, [key]: { ...cur, ...p } } };
  notify();
  save();
}

/** Remember what a connected device is called and what it runs, so it stays listed when it is off. */
export function rememberDevice(b: BoardLive) {
  const key = deviceKey(b);
  if (!key || !state.loaded) return;
  const cur = state.devices[key] ?? blank();
  const next = { ...cur, name: b.name.replace(/ via (Flipper|USB)$/, ''), kind: b.kind ?? 'sigil', board: boardModel(b) || cur.board, fw: reportedFw(b) || cur.fw };
  if (next.name === cur.name && next.kind === cur.kind && next.board === cur.board && next.fw === cur.fw && Date.now() - cur.seen < 60000) return;
  state = { ...state, devices: { ...state.devices, [key]: { ...next, seen: Date.now() } } };
  notify();
  save();
}

export function forgetNotes(key: string) {
  const { [key]: _gone, ...rest } = state.devices;
  state = { ...state, devices: rest };
  notify();
  save();
}

export const notesFor = (key: string): DeviceNotes => {
  const d = state.devices[key];
  return { antenna: d?.antenna ?? '', firmware: d?.firmware ?? '', comments: d?.comments ?? '' };
};
