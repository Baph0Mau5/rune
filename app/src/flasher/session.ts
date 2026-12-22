// Phones: flashing isn't available yet (Linux desktop first). Same API as session.web.ts.
import type { Board, Detected, Firmware, Manifest } from './core';
import { fetchManifest } from './core';

export const FLASH_SUPPORTED = false;
export type Step = 'start' | 'connect' | 'listen' | 'chip' | 'choose' | 'flash' | 'done';
export type LogLine = { text: string; kind: 'info' | 'good' | 'bad' | 'dim' };
export type PickerPort = { portId: string; portName?: string; displayName?: string; vendorId?: string; productId?: string };
export type BackupFile = { name: string; size: number; mtime: number };
export type FlashState = {
  step: Step; busy: boolean; log: LogLine[]; manifest: Manifest | null; manifestError?: string;
  det: Detected | null; firmware: Firmware; choice: Board | null; confirmed: boolean; backup: boolean;
  progress: { label: string; pct: number } | null; error?: string; result?: { ok: boolean; text: string };
  backupPath?: string; ports: PickerPort[] | null;
  mode: 'flash' | 'restore'; restoreFile: BackupFile | null; restoreCheck: RestoreCheck | null;
};
export type RestoreCheck = { size: number; board?: string; mac?: string; problem: string | null; otherBoard: boolean };

let state: FlashState = { step: 'start', busy: false, log: [], manifest: null, det: null, firmware: 'sigil-sense', choice: null, confirmed: false, backup: true, progress: null, ports: null, mode: 'flash', restoreFile: null, restoreCheck: null };
const listeners = new Set<(s: FlashState) => void>();
const set = (p: Partial<FlashState>) => { state = { ...state, ...p }; listeners.forEach((l) => l(state)); };
export const getFlash = () => state;
export function subscribeFlash(cb: (s: FlashState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
export async function loadManifest() {
  try { set({ manifest: await fetchManifest(), manifestError: undefined }); } catch (e: any) { set({ manifestError: e?.message ?? String(e) }); }
}
const unsupported = async () => { set({ error: 'Flashing works on the Linux desktop app for now.' }); };
export const connect = unsupported, flash = unsupported, reset = unsupported, restore = unsupported;
export const startRestore = (_f: BackupFile) => {};
export const pickPort = (_id: string) => {};
export const choose = (_b: Board | null) => {};
export const setFirmware = (_f: Firmware) => {};
export const setConfirmed = (_v: boolean) => {};
export const setBackup = (_v: boolean) => {};
type Files = { saveBackup(name: string, data: Uint8Array): Promise<string>; listBackups(): Promise<BackupFile[]>; readBackup(name: string): Promise<Uint8Array>; openBackups(): Promise<void>; backupDir(): Promise<string> };
export const files = (): Files | undefined => undefined;
