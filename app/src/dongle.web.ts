// Desktop (Windows/Linux): read a USB GPS dongle over Web Serial and forward fixes to the wardriver.
// In the Electron shell, the port picker is drawn by our own UI (see SerialPicker / desktop/preload.js);
// in plain Chrome/Edge the browser shows its own picker.
import { post } from './api';
import { getSecret, setSecret } from './storage';
import { Fix, NmeaParser } from './nmea';

export const DONGLE_SUPPORTED = typeof navigator !== 'undefined' && 'serial' in navigator;
export const BAUDS = [4800, 9600, 38400, 115200];

export type DongleState = {
  status: 'off' | 'choosing' | 'connecting' | 'reading' | 'error';
  port?: string;
  baud: number;
  fix?: Fix;
  sentences: number;
  sent: number;
  lastSendError?: string;
  error?: string;
};

// ---- minimal Web Serial typings (not in TypeScript's DOM lib) ----
type SerialPortInfo = { usbVendorId?: number; usbProductId?: number };
type SerialPortLike = {
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): SerialPortInfo;
  readable: ReadableStream<Uint8Array> | null;
};
const serial = () => (navigator as any).serial as {
  requestPort(o?: object): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
  addEventListener(t: 'disconnect', cb: (e: any) => void): void;
};

// Common GPS USB-serial bridges, for labels and for auto-selection.
const KNOWN: Record<number, string> = {
  0x1546: 'u-blox', 0x067b: 'Prolific', 0x10c4: 'Silicon Labs', 0x0403: 'FTDI', 0x1a86: 'CH340',
  0x0e8d: 'MediaTek', 0x091e: 'Garmin', 0x1d6b: 'Linux gadget', 0x2341: 'Arduino',
};
export const describe = (i: SerialPortInfo) =>
  i.usbVendorId != null
    ? `${KNOWN[i.usbVendorId] ?? 'USB serial'} ${hex(i.usbVendorId)}:${hex(i.usbProductId ?? 0)}`
    : 'Serial port';
const hex = (n: number) => n.toString(16).padStart(4, '0');

type Saved = { vid?: number; pid?: number; baud: number; enabled: boolean };
const KEY = 'sigil.dongle';

let state: DongleState = { status: 'off', baud: 9600, sentences: 0, sent: 0 };
let port: SerialPortLike | null = null;
let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
let stopping = false;
let unplugHooked = false;
const listeners = new Set<(s: DongleState) => void>();

function set(patch: Partial<DongleState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export function subscribeDongle(cb: (s: DongleState) => void): () => void {
  listeners.add(cb);
  cb(state);
  return () => listeners.delete(cb);
}

async function save(s: Saved) { await setSecret(KEY, JSON.stringify(s)); }
async function saved(): Promise<Saved | null> {
  try { return JSON.parse((await getSecret(KEY)) ?? 'null'); } catch { return null; }
}

/** User-initiated connect: shows the port picker. */
export async function connectDongle(baud: number) {
  if (!DONGLE_SUPPORTED) return;
  await disconnectDongle(false);
  set({ status: 'choosing', baud, error: undefined });
  let p: SerialPortLike;
  try {
    p = await serial().requestPort();
  } catch {
    set({ status: 'off' }); // picker cancelled
    return;
  }
  await open(p, baud);
}

/** On launch: reopen the dongle used last time, without asking, if it is plugged in. */
export async function autoStartDongle() {
  if (!DONGLE_SUPPORTED) return;
  const s = await saved();
  if (!s?.enabled) { if (s) set({ baud: s.baud }); return; }
  const ports = await serial().getPorts();
  const p = ports.find((x) => x.getInfo().usbVendorId === s.vid && x.getInfo().usbProductId === s.pid) ?? ports[0];
  if (p) await open(p, s.baud);
  else set({ status: 'error', baud: s.baud, error: 'Last-used GPS dongle is not plugged in. Plug it in and tap Connect.' });
}

export async function disconnectDongle(forget = true) {
  stopping = true;
  try { await reader?.cancel(); } catch { /* already closed */ }
  try { await port?.close(); } catch { /* already closed */ }
  reader = null;
  port = null;
  stopping = false;
  if (forget) {
    const s = await saved();
    await save({ ...(s ?? { baud: state.baud }), enabled: false });
    set({ status: 'off', fix: undefined, port: undefined, error: undefined });
  }
}

async function open(p: SerialPortLike, baud: number) {
  const info = p.getInfo();
  set({ status: 'connecting', port: describe(info), baud, sentences: 0, sent: 0, fix: undefined, error: undefined });
  try {
    await p.open({ baudRate: baud });
  } catch (e: any) {
    const linux = /Linux/.test(navigator.userAgent);
    set({ status: 'error', error: `Could not open port: ${e?.message ?? e}` +
      (linux ? ' (on Linux, add yourself to the serial group: sudo usermod -aG uucp $USER on Arch, or dialout on Debian/Ubuntu, then log out and in)' : '') });
    return;
  }
  port = p;
  await save({ vid: info.usbVendorId, pid: info.usbProductId, baud, enabled: true });
  set({ status: 'reading' });
  if (!unplugHooked) {
    unplugHooked = true;
    serial().addEventListener('disconnect', (e: any) => {
      if (e.target === port) { port = null; set({ status: 'error', error: 'GPS dongle unplugged. Plug it back in and tap Connect.' }); }
    });
  }
  readLoop(p);
}

async function readLoop(p: SerialPortLike) {
  const parser = new NmeaParser();
  const decoder = new TextDecoder();
  let lastSend = 0;
  const started = Date.now();
  const watchdog = setInterval(() => {
    if (state.status === 'reading' && parser.sentences === 0 && Date.now() - started > 5000) {
      set({ error: `No NMEA data at ${state.baud} baud. Try another speed (most dongles use 9600 or 4800).` });
    }
  }, 2000);
  try {
    while (p.readable && !stopping) {
      reader = p.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return; // port closed
          parser.push(decoder.decode(value, { stream: true }), (fix) => {
            set({ fix, sentences: parser.sentences, error: undefined });
            if (Date.now() - lastSend < 900) return;
            lastSend = Date.now();
            post('/api/gps', { lat: fix.lat, lon: fix.lon, alt: fix.alt, speed: fix.speed })
              .then(() => set({ sent: state.sent + 1, lastSendError: undefined }))
              .catch((e) => set({ lastSendError: String(e?.message ?? e) }));
          });
          if (parser.sentences !== state.sentences) set({ sentences: parser.sentences, fix: { ...parser.fix } });
        }
      } finally {
        reader.releaseLock();
      }
    }
  } catch (e: any) {
    if (!stopping) set({ status: 'error', error: `Serial read failed: ${e?.message ?? e}` });
  } finally {
    clearInterval(watchdog);
  }
}

// ---- Electron port picker bridge (desktop/preload.js) ----
export type PickerPort = { portId: string; portName: string; displayName?: string; vendorId?: string; productId?: string };
type Bridge = { onSerialPorts(cb: (ports: PickerPort[]) => void): void; chooseSerialPort(id: string): void };
export const desktopBridge: Bridge | undefined = typeof window !== 'undefined' ? (window as any).sigilDesktop : undefined;
export const labelPickerPort = (p: PickerPort) => {
  const vid = p.vendorId ? parseInt(p.vendorId, 16) : undefined;
  const known = vid != null ? KNOWN[vid] : undefined;
  return `${p.displayName || known || 'Serial port'} (${p.portName})`;
};
export const isLikelyGps = (p: PickerPort) => p.vendorId != null && parseInt(p.vendorId, 16) in KNOWN;
