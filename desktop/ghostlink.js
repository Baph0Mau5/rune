// GhostLink: the BLE protocol of WarDriveGo (slickrick773's ESP32Marauder PR #1671), spoken by
// Umbravox in its WarDriveGo bridge mode and by MochiBridge. Notes: docs/protocols/mochinet-and-umbravox.md.
// Rune runs these boards through its Biscuit path: board lines are turned into Biscuit lines here
// (WD:AP into DATA:AP, WD:CAPS into the board info), and Rune's Biscuit commands into wdstream. Lines
// with no Biscuit equivalent (WD:PLAN, WD:STATUS, WD:HEALTH, a bridge's own replies) pass through as
// they are, for the board's own tab.
const SVC = '47686f73-7445-5350-4272-696467655376';
const RX = '0147686f-7374-4553-5042-726964675852';  // host writes
const TX = '0247686f-7374-4553-5042-726964675854';  // board notifies
const HEADER = 12;

const isAd = (uuids, name) => (uuids || []).includes(SVC) || /^Umbravox-/.test(name || '') || /^MochiBridge/.test(name || '');

/** Reassembles notifications into lines. A framed notification: 'G' 'B' 1 type status flags id(u32) len(u16) payload. */
class Rx {
  constructor() { this.buf = ''; }
  push(data) {
    const b = Buffer.from(data);
    let text;
    if (b.length >= HEADER && b[0] === 0x47 && b[1] === 0x42 && b[2] === 1) {
      const len = b[10] | (b[11] << 8);
      text = b.subarray(HEADER, HEADER + Math.min(len, b.length - HEADER)).toString('utf8');
    } else text = b.toString('utf8');
    this.buf += text;
    const out = [];
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (line) out.push(line);
    }
    if (this.buf.length > 8192) this.buf = '';
    return out;
  }
}

const kv = (s) => { const o = {}; for (const m of s.matchAll(/(\w+)=(\S*)/g)) o[m[1]] = m[2]; return o; };
const unhex = (h) => { try { return Buffer.from(h || '', 'hex').toString('utf8'); } catch { return ''; } };
const flat = (s) => s.replace(/[\x00-\x1f,\x7f]/g, '_');
const AUTH = { OPEN: '[OPEN]', WEP: '[WEP]', WPA: '[WPA_PSK]', WPA2: '[WPA2_PSK]', WPA3: '[WPA3_PSK]', WPA2_WPA3: '[WPA2_WPA3_PSK]', WPA2_ENTERPRISE: '[WPA2_ENTERPRISE]' };
// "Umbravox_WS_C5_35" -> "Umbravox WS C5 35"; the maker from the name.
const pretty = (n) => String(n || '').replace(/_/g, ' ').trim();
const maker = (n) => (/^umbravox/i.test(n || '') ? 'Umbravox' : /^mochi/i.test(n || '') ? 'MochiNet' : undefined);

/** One board line as the lines Rune's Biscuit code reads. */
function toBiscuit(line) {
  if (line.startsWith('WD:AP ')) {
    const f = kv(line.slice(6));
    if (!f.bssid || f.rssi == null || !f.ch) return [];
    return [`DATA:AP:${flat(unhex(f.ssid_hex))},${f.bssid.toUpperCase()},${Number(f.ch)},${Number(f.rssi)},${AUTH[f.auth] ?? '[UNKNOWN]'}`];
  }
  if (line.startsWith('WD:BT ')) {
    const f = kv(line.slice(6));
    if (!f.mac || f.rssi == null) return [];
    return [`DATA:BT:${flat(unhex(f.name_hex))},${f.mac.toUpperCase()},${Number(f.rssi)},BLE`];
  }
  if (line.startsWith('WD:CAPS ')) {
    const f = kv(line.slice(8));
    const board = f.board_name || f.board || '';
    // fw=99.99.99 is Umbravox's compatibility sentinel, not a release number.
    const fw = f.fw && f.fw !== '99.99.99' ? f.fw : undefined;
    return [JSON.stringify({ t: 'binfo', model: pretty(board) || 'GhostLink board', fw, mfr: maker(board), link: 'ghostlink' }), line];
  }
  if (line.startsWith('WD:BEGIN')) return ['STATUS:2:Scan started', line];
  if (line.startsWith('WD:END')) return ['STATUS:1:Ready', line];
  return [line];
}

const CH24 = Array.from({ length: 14 }, (_, i) => i + 1).join(',');
const CH5 = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165, 169, 173, 177].join(',');
/** A command Rune sends a Biscuit, as the board's command; null when it has none (left unsent). */
function fromBiscuit(line) {
  const s = String(line).trim();
  if (!s.startsWith('CMD:') && !s.startsWith('TIME:')) return s; // the board's own commands go as they are
  const name = (s.match(/^CMD:([a-z0-9]+)/) || [])[1];
  if (name === 'wardriveall' || name === 'scanap' || name === 'btwardrive' || name === 'flockwardrive' || name === 'btflockwardrive') return 'wdstream start';
  if (name === 'wardrive') return `wdstream start -wifi -ch ${CH24}`;
  if (name === 'wardrive5g') return `wdstream start -wifi -ch ${CH5}`;
  if (name === 'stopscan') return 'wdstream stop';
  return null; // Biscuit node commands, TIME:SYNC: nothing to send
}

module.exports = { SVC, RX, TX, isAd, Rx, toBiscuit, fromBiscuit, maker };
