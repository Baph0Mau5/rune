// Dev only (?rites=tab): a made-up UMBRAVOX core and its access points, so War Rig > UMBRAVOX can be seen and
// screenshotted without hardware. Never used unless the page was opened with that query.
import type { BoardLive } from '../boards/types';
import { noteAp } from '../drive/feed';

export const DEV_TAB = typeof location !== 'undefined' && /[?&]rites=tab\b/.test(location.search);
const NAME = 'UMBRAVOX-7C2A';
const CH = [1, 1, 6, 6, 6, 11, 11, 3, 9, 13, 36, 40, 44, 149, 157, 161];

let started = false;
export function startDevFeed() {
  if (!DEV_TAB || started) return;
  started = true;
  const tick = (k: number) => {
    for (let i = 0; i < 46; i++) {
      if ((i + k) % 3 && k) continue; // a third of them heard each pass
      const mac = `AA:BB:CC:${(0x10 + i).toString(16).toUpperCase()}:${((i * 37) & 255).toString(16).padStart(2, '0').toUpperCase()}:${((i * 91) & 255).toString(16).padStart(2, '0').toUpperCase()}`;
      noteAp({ mac, name: `net-${i}`, ch: CH[i % CH.length], rssi: -38 - ((i * 23 + k * 3) % 52), auth: 'WPA2' }, NAME);
    }
  };
  let k = 0;
  tick(k);
  setInterval(() => tick(++k), 2000);
}

export function devBoard(): BoardLive {
  const now = Date.now();
  const up = Math.floor((now / 1000) % 100000);
  return {
    address: 'dev:umbravox', name: NAME, status: 'connected', kind: 'sigil', connectedAt: now - 60000,
    info: { fw: 'umbravox/2.0.1', board: 'Waveshare ESP32-C5', screen: true, sd: true, id: '7C2A' } as any,
    stat: { wifi: 1665 + (up % 50), ble: 2903 + (up % 20), up, ch: 6, run: true }, rate: { wifi: Math.floor(now / 2000) % 2 ? 400 : 20, ble: 40 }, run: true,
    cluster: { role: 'core', linked: true, nodes: 3 },
    cnodes: {
      A1B2: { id: 'A1B2', rx: 800 + Math.floor(now / 2000), lastAt: Math.floor(now / 2000) * 2000 },
      C3D4: { id: 'C3D4', rx: 455, lastAt: now - 9000, via: '9F00' },
      E5F6: { id: 'E5F6', rx: 61, lastAt: now - 95000, via: '9F00' },
    },
    ccoords: { '9F00': { id: '9F00', nodes: 2, rx: 516, lastAt: now - 2000 } },
    log: ['umbravox/2.0.1 core up', 'node A1B2 joined', 'node C3D4 joined', 'stream on'],
  };
}

/** Dev only (?rites=home): made-up devices for the seal behind the pages; one is heard every 2 s, one has dropped. */
export const DEV_HOME = typeof location !== 'undefined' && /[?&]rites=home\b/.test(location.search);
export function devHomeBoards(): { address: string; status: string; heardAt?: number; rate?: { wifi: number; ble: number } }[] {
  if (!DEV_HOME) return [];
  const now = Date.now();
  return [
    { address: 'dev:core', status: 'connected', heardAt: Math.floor(now / 2000) * 2000, rate: { wifi: 180, ble: 30 } },
    { address: 'dev:flipper', status: 'connected', heardAt: now - 9000 },
    { address: 'dev:biscuit', status: 'connected', heardAt: Math.floor(now / 5000) * 5000 },
    { address: 'dev:node', status: 'lost', heardAt: now - 120000 },
    { address: 'dev:usb', status: 'connected', heardAt: now - 3000 },
  ];
}
