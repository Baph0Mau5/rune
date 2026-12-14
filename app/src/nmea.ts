// Minimal NMEA 0183 parser for USB GPS dongles (u-blox, SiRF, MediaTek, …).
// Uses RMC for position/speed/validity and GGA for fix quality, satellites and altitude.

export type Fix = {
  valid: boolean;
  lat: number;
  lon: number;
  alt: number | null;    // metres above MSL
  speed: number | null;  // m/s
  sats: number | null;
  quality: number;       // GGA fix quality: 0 none, 1 GPS, 2 DGPS, 4/5 RTK, 6 dead-reckoning
};

function checksumOk(line: string): boolean {
  const star = line.lastIndexOf('*');
  if (star < 0) return true; // some receivers omit it
  let sum = 0;
  for (let i = 1; i < star; i++) sum ^= line.charCodeAt(i);
  return parseInt(line.slice(star + 1, star + 3), 16) === sum;
}

/** ddmm.mmmm + hemisphere -> signed decimal degrees */
function coord(v: string, hemi: string): number | null {
  if (!v) return null;
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  const deg = Math.floor(n / 100);
  const val = deg + (n - deg * 100) / 60;
  return hemi === 'S' || hemi === 'W' ? -val : val;
}

const num = (v: string) => (v === '' || v == null ? null : Number.isFinite(+v) ? +v : null);

export class NmeaParser {
  fix: Fix = { valid: false, lat: 0, lon: 0, alt: null, speed: null, sats: null, quality: 0 };
  sentences = 0;
  private buf = '';

  /** Feed raw serial text; calls onPosition for every valid RMC (normally 1 Hz). */
  push(chunk: string, onPosition: (f: Fix) => void) {
    this.buf += chunk;
    if (this.buf.length > 8192) this.buf = this.buf.slice(-1024); // binary noise / wrong baud
    let nl: number;
    while ((nl = this.buf.search(/\r?\n/)) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1).replace(/^\n/, '');
      if (this.line(line)) onPosition({ ...this.fix });
    }
  }

  /** Returns true when the line produced a new valid position. */
  line(line: string): boolean {
    if (!line.startsWith('$') || !checksumOk(line)) return false;
    const f = line.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',');
    const type = f[0].slice(3); // strip $GP / $GN / $GL / $GA / $BD talker
    if (type === 'GGA') {
      this.sentences++;
      this.fix.quality = num(f[6]) ?? 0;
      this.fix.sats = num(f[7]);
      this.fix.alt = num(f[9]);
      return false;
    }
    if (type === 'RMC') {
      this.sentences++;
      const lat = coord(f[3], f[4]);
      const lon = coord(f[5], f[6]);
      this.fix.valid = f[2] === 'A' && lat !== null && lon !== null;
      if (!this.fix.valid) return false;
      this.fix.lat = lat!;
      this.fix.lon = lon!;
      const knots = num(f[7]);
      this.fix.speed = knots === null ? null : knots * 0.514444;
      return true;
    }
    if (type === 'GSA' || type === 'GSV' || type === 'VTG' || type === 'GLL') this.sentences++;
    return false;
  }
}
