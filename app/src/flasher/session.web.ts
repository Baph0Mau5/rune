// Flashing over Web Serial (Electron desktop and Chromium browsers): detect the board, let the
// person confirm it, optionally back it up, flash Sigil or Rune Link, then check what the board says it is.
// Same steps as the public browser flasher. Restore mode writes a saved backup back instead.
import { ESPLoader, Transport } from './vendor/esptool-js-0.7.1.js';
import {
  BRIDGE, Board, CHIP, Detected, FIRMWARE_NAME, Firmware, HINTS, Manifest, SETTINGS, USB_FILTERS, fetchManifest, fileUrl,
  backupMeta, defaultFirmware, findLinkHello, findSigilInfo, firmwaresFor, fwOf, hex4, imageProblem, keepsSettings, md5hex,
  parseSize, sha256hex, tooSmall,
} from './core';

export const FLASH_SUPPORTED = typeof navigator !== 'undefined' && 'serial' in navigator;

export type Step = 'start' | 'connect' | 'listen' | 'chip' | 'choose' | 'flash' | 'done';
export type LogLine = { text: string; kind: 'info' | 'good' | 'bad' | 'dim' };
export type PickerPort = { portId: string; portName?: string; displayName?: string; vendorId?: string; productId?: string };
export type FlashState = {
  step: Step; busy: boolean; log: LogLine[];
  manifest: Manifest | null; manifestError?: string;
  det: Detected | null; firmware: Firmware; choice: Board | null; confirmed: boolean; backup: boolean;
  progress: { label: string; pct: number } | null;
  error?: string; result?: { ok: boolean; text: string }; backupPath?: string;
  mode: 'flash' | 'restore'; restoreFile: BackupFile | null; restoreCheck: RestoreCheck | null;
  ports: PickerPort[] | null; // Electron: our own port picker is showing (vendorId/productId are decimal strings)
};

export type RestoreCheck = { size: number; board?: string; mac?: string; problem: string | null; otherBoard: boolean };
type Bridge = { onSerialPorts(cb: (p: PickerPort[]) => void): () => void; chooseSerialPort(id: string): void; holdSerial?(on: boolean): Promise<boolean> };
type Files = { saveBackup(name: string, data: Uint8Array): Promise<string>; listBackups(): Promise<BackupFile[]>; readBackup(name: string): Promise<Uint8Array>; openBackups(): Promise<void>; backupDir(): Promise<string> };
export type BackupFile = { name: string; size: number; mtime: number };
const serialBridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).sigilDesktop : undefined);
export const files = (): Files | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Electron: Rune's own USB link (serial.js) keeps Espressif boards such as a T-Dongle or a Rune
 *  Link open. Take the ports from it while the flasher works, and give them back when it is done. */
const holdSerial = async (on: boolean) => { try { await serialBridge()?.holdSerial?.(on); } catch { /* older desktop shell */ } };

let state: FlashState = {
  step: 'start', busy: false, log: [], manifest: null, det: null, firmware: 'sigil-sense', choice: null,
  confirmed: false, backup: true, progress: null, ports: null, mode: 'flash', restoreFile: null, restoreCheck: null,
};
const listeners = new Set<(s: FlashState) => void>();
function set(p: Partial<FlashState>) { state = { ...state, ...p }; listeners.forEach((l) => l(state)); }
export const getFlash = () => state;
export function subscribeFlash(cb: (s: FlashState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

function log(text: string, kind: LogLine['kind'] = 'info') { set({ log: [...state.log.slice(-300), { text, kind }] }); }
const terminal = { clean() {}, writeLine: (d: string) => log(d, 'dim'), write: (d: string) => log(d, 'dim') };
const progress = (label: string, done: number, total: number) =>
  set({ progress: { label, pct: total ? Math.min(100, Math.floor((100 * done) / total)) : 0 } });

let port: any = null, loader: ESPLoader | null = null, transport: Transport | null = null;

async function run(fn: () => Promise<void>) {
  if (state.busy) return;
  set({ busy: true, error: undefined });
  try { await fn(); } catch (e: any) {
    const msg = e?.message ?? String(e);
    if (/No port selected|NotFoundError|cancel/i.test(msg)) { log('No board picked.', 'dim'); set({ step: 'start' }); await holdSerial(false); }
    else { log('Error: ' + msg, 'bad'); set({ error: msg }); }
  } finally { set({ busy: false, ports: null }); }
}

export async function loadManifest() {
  try {
    const m = await fetchManifest();
    set({ manifest: m, manifestError: undefined });
    const links = m.boards.filter((b) => fwOf(b) === 'rune-link').length;
    if (!state.log.length) log(`Firmware ${m.version}: ${m.boards.length - links} board profiles on the flasher site${links ? `, and Rune Link for ${links}` : ''}.`);
  } catch (e: any) { set({ manifestError: e?.message ?? String(e) }); }
}

/** Electron: the main process hands us the port list; the person picks one in our UI. */
export function pickPort(id: string) { set({ ports: null }); serialBridge()?.chooseSerialPort(id); }

export const connect = () => run(async () => {
  if (state.mode === 'flash' && !state.manifest) await loadManifest();
  if (state.mode === 'flash' && !state.manifest) throw new Error('Could not load the firmware list from the flasher site.');
  set({ step: 'connect', det: null, choice: null, confirmed: false, result: undefined, backupPath: undefined, progress: null });
  await holdSerial(true);
  await sleep(300);   // let the main process close the port before we ask for it
  const off = serialBridge()?.onSerialPorts((ports) => {
    const ours = ports.filter((p) => !p.vendorId || USB_FILTERS.some((f) => Number(p.vendorId) === f.usbVendorId));
    set({ ports: ours.length ? ours : ports });
  });
  try { port = await (navigator as any).serial.requestPort({ filters: USB_FILTERS }); }
  finally { off?.(); set({ ports: null }); }

  const info = port.getInfo();
  const det: Detected = { usbVendorId: info.usbVendorId, usbProductId: info.usbProductId, sigil: null, hints: [], link: null };
  set({ det, step: 'listen' });
  log(`Connected: ${BRIDGE[info.usbVendorId] || 'USB serial'} (${hex4(info.usbVendorId)}:${hex4(info.usbProductId)}).`);

  log('Listening to the firmware it runs now...');
  const text = await listen(port, 5000);
  det.sigil = findSigilInfo(text);
  det.link = det.sigil ? null : findLinkHello(text);
  if (det.sigil) log(`It is running Sigil firmware and says it is "${det.sigil.board}" (ID ${det.sigil.id}).`, 'good');
  else if (det.link) log(`It is running Rune Link ${det.link.ver ?? ''}${det.link.bundle ? ' (the bundle with Sigil)' : ''} and says it is "${det.link.board}".`, 'good');
  else {
    for (const h of HINTS) if (h.re.test(text)) { det.hints.push(h); log(h.why + '.'); }
    if (!det.hints.length) log('No firmware we recognise answered (that is normal for many boards).');
  }

  set({ step: 'chip' });
  log('Reading the chip (the board restarts into its download mode)...');
  transport = new Transport(port, false);
  loader = new ESPLoader({ transport, baudrate: 921600, romBaudrate: 115200, terminal } as any);
  det.desc = await loader.main('default_reset');
  det.chipName = (loader as any).chip.CHIP_NAME;
  det.chip = CHIP[det.chipName!];
  det.mac = String(await (loader as any).chip.readMac(loader)).toUpperCase();
  det.flashSize = (await (loader as any).detectFlashSize()) || '';
  det.flashBytes = parseSize(det.flashSize);
  set({ det: { ...det } });
  if (state.mode === 'restore') await checkRestore(det);
  else if (!det.chip) throw new Error(`${det.chipName} is not a chip Sigil supports yet.`);
  else set({ firmware: defaultFirmware(det, firmwaresFor(state.manifest!.boards, det.chip)) });
  set({ step: 'choose' });
});

let restoreImage: Uint8Array | null = null;

/** Restore mode: start from a saved backup (the Backups page), then connect the board. */
export function startRestore(f: BackupFile) {
  if (state.busy) return;
  restoreImage = null;
  set({ mode: 'restore', restoreFile: f, restoreCheck: null, step: 'start', det: null, choice: null, confirmed: false, progress: null, result: undefined, error: undefined, backupPath: undefined, log: [] });
  log(`Restore ${f.name}: connect the board it goes on.`);
}

async function checkRestore(det: Detected) {
  const f = files(), rf = state.restoreFile;
  if (!f || !rf) throw new Error('Pick a backup first.');
  restoreImage = await f.readBackup(rf.name);
  const chip = (loader as any).chip;
  const meta = backupMeta(rf.name);
  const problem = imageProblem(restoreImage, { name: chip.CHIP_NAME, id: chip.IMAGE_CHIP_ID, bootOffset: chip.BOOTLOADER_FLASH_OFFSET }, det.flashBytes);
  const otherBoard = !!(meta.mac && det.mac && meta.mac !== det.mac);
  set({ restoreCheck: { size: restoreImage.length, ...meta, problem, otherBoard } });
  if (problem) log(problem, 'bad');
  else log(otherBoard ? `The backup came from another board (MAC ${meta.mac}).` : 'The backup fits this board.', otherBoard ? 'bad' : 'good');
}

/** Read the whole flash chip and save it, before anything is written. */
async function backupCurrent(id: string, det: Detected) {
  const size = det.flashBytes;
  if (!size) throw new Error('Could not tell the flash size, so the backup cannot be made. Turn off "Back up first" to go on anyway.');
  log(`Backing up all ${det.flashSize} of flash...`);
  const t0 = Date.now();
  const data: Uint8Array = await (loader as any).readFlash(0, size, (_p: unknown, done: number, total: number) => progress('Backing up current firmware', done, total));
  const name = `${id}-${(det.mac || 'unknown').replace(/:/g, '')}-backup-${new Date().toISOString().slice(0, 10)}.bin`;
  const saved = await saveBackup(name, data);
  set({ backupPath: saved });
  log(`Backup saved: ${saved} (${Math.round((Date.now() - t0) / 1000)} s). Keep it: it is the only way back to the old firmware.`, 'good');
}

/** Restart the board out of download mode and listen to what it runs now. */
async function restartAndListen(): Promise<string | null> {
  log('Restarting the board...');
  await (loader as any).after('hard_reset');
  await transport!.disconnect();
  loader = null; transport = null;
  progress('Checking the board', 0, 1);
  await sleep(1500);
  try { return await listen(port, 6000); }
  catch { log('The board restarted on a new USB connection; it could not be re-checked here (normal for native-USB boards).', 'dim'); return null; }
}

export const restore = () => run(async () => {
  const det = state.det, rc = state.restoreCheck, rf = state.restoreFile;
  if (!det || !loader || !transport || !rc || !rf || !restoreImage) throw new Error('Pick a backup and connect the board first.');
  if (rc.problem) throw new Error(rc.problem);
  set({ step: 'flash' });
  if (state.backup) await backupCurrent(det.sigil?.board ?? 'board', det);

  log(`Writing ${rf.name} (${Math.round(restoreImage.length / 1048576)}MB)...`);
  await (loader as any).writeFlash({
    fileArray: [{ data: restoreImage, address: 0 }], flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true,
    reportProgress: (_i: number, done: number, total: number) => progress('Writing the backup', done, total),
    calculateMD5Hash: (image: Uint8Array) => md5hex(image),
  });
  log('Written and verified.', 'good');
  restoreImage = null;

  const text = await restartAndListen();
  progress('Done', 1, 1);
  const sig = text ? findSigilInfo(text) : null;
  const link = text && !sig ? findLinkHello(text) : null;
  const hint = text && !sig && !link ? HINTS.find((h) => h.re.test(text)) : undefined;
  await holdSerial(false);
  const result = {
    ok: true,
    text: sig ? `Restored. The board restarted running Sigil as "${sig.board}" (ID ${sig.id}).`
      : link ? `Restored. The board restarted running Rune Link ${link.ver ?? ''} as "${link.board}".`
      : hint ? `Restored. ${hint.why}.`
      : 'Restored and verified. Unplug and replug the board; it starts on the firmware from the backup.',
  };
  log(result.text, 'good');
  set({ step: 'done', result });
});

export function choose(b: Board | null) { set({ choice: b, confirmed: false }); }
/** Sigil or Rune Link: the board list changes, so the pick is cleared. */
export function setFirmware(f: Firmware) { if (f !== state.firmware) set({ firmware: f, choice: null, confirmed: false }); }
export function setConfirmed(v: boolean) { set({ confirmed: v }); }
export function setBackup(v: boolean) { set({ backup: v }); }

export const flash = () => run(async () => {
  const b = state.choice, det = state.det;
  if (!b || !det || !loader || !transport) throw new Error('Connect a board and pick it first.');
  if (tooSmall(det, b)) throw new Error(`This board has only ${det.flashSize} of flash; ${b.name} needs ${(b.minFlash ?? 0) / 1048576} MB.`);
  const fw = fwOf(b), what = FIRMWARE_NAME[fw];
  set({ step: 'flash' });

  if (state.backup) await backupCurrent(b.id, det);

  const list: { data: Uint8Array; address: number }[] = [];
  for (const f of b.files) {
    progress('Downloading firmware', list.length, b.files.length);
    const r = await fetch(fileUrl(f.path), { cache: 'no-store' });
    if (!r.ok) throw new Error(`Missing firmware file ${f.path}`);
    const data = new Uint8Array(await r.arrayBuffer());
    if ((await sha256hex(data)) !== f.sha256) throw new Error(`Firmware file ${f.path} is damaged (checksum mismatch). Try again to re-download it.`);
    list.push({ data, address: f.address });
  }
  log(`Downloaded and checked ${list.length} firmware files.`, 'good');
  // Stock firmware's saved data is cleared; Sigil and Rune Link share the area (settings, pairings), so it stays.
  if (!keepsSettings(det)) list.push({ data: new Uint8Array(SETTINGS.size).fill(0xff), address: SETTINGS.address });
  list.sort((x, y) => x.address - y.address);

  log(`Flashing ${b.name}...`);
  await (loader as any).writeFlash({
    fileArray: list, flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true,
    reportProgress: (i: number, done: number, total: number) => progress(`Writing ${i + 1} of ${list.length}`, done, total),
    calculateMD5Hash: (image: Uint8Array) => md5hex(image),
  });
  log('Written and verified.', 'good');

  const text = await restartAndListen();
  progress('Done', 1, 1);
  await holdSerial(false);   // Rune may open it again now (a Rune Link joins the Rune Link page)
  let result;
  if (fw === 'rune-link') {
    const hello = text ? findLinkHello(text) : null;
    if (hello && hello.board === b.link) result = { ok: true, text: `Done. The board restarted as a Rune Link ${hello.ver ?? ''} and reports itself as "${hello.board}"${hello.bundle ? ' (bundle: Rune switches it to Sigil from the Rune Link page)' : ''}.` };
    else if (hello) result = { ok: false, text: `Flashed, but the Rune Link reports "${hello.board}". Check you picked the right board.` };
    else result = { ok: true, text: 'Flashed and verified. Unplug and replug the board; it starts as a Rune Link and shows up on the Rune Link page.' };
  } else {
    const verdict = text ? findSigilInfo(text) : null;
    if (verdict && verdict.board === b.id) result = { ok: true, text: `Done. The board restarted running Sigil and reports itself as "${verdict.board}" (ID ${verdict.id}).` };
    else if (verdict) result = { ok: false, text: `Flashed, but the board reports "${verdict.board}". Check you picked the right board.` };
    else result = { ok: true, text: `Flashed and verified. Unplug and replug the board; it starts in ${what}.` };
  }
  log(result.text, result.ok ? 'good' : 'bad');
  set({ step: 'done', result });
});

export const reset = () => run(async () => {
  try { if (loader) await (loader as any).after('hard_reset'); } catch { /* already gone */ }
  try { if (transport) await transport.disconnect(); } catch { /* already gone */ }
  try { if (port && port.readable) await port.close(); } catch { /* already closed */ }
  loader = null; transport = null; port = null; restoreImage = null;
  await holdSerial(false);
  set({ mode: 'flash', restoreFile: null, restoreCheck: null, step: 'start', det: null, choice: null, confirmed: false, progress: null, result: undefined, error: undefined, backupPath: undefined });
});

async function listen(p: any, ms: number) {
  await p.open({ baudRate: 115200 });
  try { await p.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* not all bridges */ }
  const reader = p.readable.getReader(), writer = p.writable.getWriter();
  const dec = new TextDecoder();
  let text = '';
  const pump = (async () => {
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value, { stream: true }); if (text.length > 200000) text = text.slice(-100000); } } catch { /* port closed */ }
  })();
  // `info` for Sigil, the hello for a Rune Link; each ignores the other's.
  const ask = new TextEncoder().encode('\ninfo\n{"c":"hello"}\n');
  for (const t of [700, 2200, 3600]) setTimeout(() => writer.write(ask).catch(() => {}), t);
  await sleep(ms);
  try { await reader.cancel(); } catch { /* done */ }
  await pump;
  reader.releaseLock();
  writer.releaseLock();
  await p.close();
  return text;
}

async function saveBackup(name: string, data: Uint8Array): Promise<string> {
  const f = files();
  if (f) return f.saveBackup(name, data);
  // Plain browser: download it.
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/octet-stream' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return `Downloads/${name}`;
}
