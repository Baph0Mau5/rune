// The driven route as a pixel mosaic (approved board): a 16 px lattice on screen, each cell coloured
// by how much driving passed through it. One pass reads as a lime core with a violet edge, roads
// driven again turn white. Optional fog: 32 px tiles darken with distance from anything driven,
// with a little jitter per tile so the edge breaks up like a mosaic.
// Cells are kept in world pixels for the current zoom, so panning only redraws; the cells are
// worked out again when the zoom or the route changes (appendRoute adds new points to them).
import L from 'leaflet';

const G = 16;          // heat cell, screen px
const F = 32;          // fog tile, screen px
const KEY = 33554432;  // 2^25: cell x,y packed into one number (world px at z19 / 16 < 2^25)
const JUMP_M = 2000;   // a gap longer than this between two fixes is not drawn as driving

// Heat steps from the board: [lowest value, colour, opacity].
const LEVELS: [number, string, number][] = [[0.5, '#4A3AA8', 0.5], [1.2, '#7A5CE0', 0.7], [2.0, '#C8FF2E', 0.92], [4.5, '#F2F5EA', 0.95]];
const FOG = '5,8,15';

type Cache = { z: number; heat: Map<number, number>; near: Map<number, number>; seen: Set<number> };

const hash = (x: number, y: number) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };

export class MosaicRoute extends L.Layer {
  private pts: L.LatLng[] = [];
  private fog: boolean;
  private canvas: HTMLCanvasElement | null = null;
  private cache: Cache | null = null;
  private frame = 0;

  constructor(opts: { fog?: boolean } = {}) { super(); this.fog = !!opts.fog; }

  /** The route as [lat, lon] pairs, oldest first. */
  setRoute(ll: [number, number][]) {
    this.pts = ll.map(([a, b]) => L.latLng(a, b));
    this.cache = null;
    this.schedule();
    return this;
  }
  /** New points at the end of the route (the live map, every couple of seconds): only their
   *  segments are added to the cells, instead of working out the whole route again. */
  appendRoute(ll: [number, number][]) {
    if (!ll.length) return this;
    const add = ll.map(([a, b]) => L.latLng(a, b));
    const from = this.pts.length ? this.pts[this.pts.length - 1] : null;
    for (const p of add) this.pts.push(p);
    if (this.cache && this._map) this.addPath(this.cache, add, from);
    this.schedule();
    return this;
  }
  setFog(on: boolean) { if (on !== this.fog) { this.fog = on; this.schedule(); } return this; }

  onAdd(map: L.Map) {
    const pane = map.getPane('rune-mosaic') ?? map.createPane('rune-mosaic');
    pane.style.zIndex = '350';   // over the base map, under Leaflet's own lines and markers (400)
    pane.style.pointerEvents = 'none';
    const c = document.createElement('canvas');
    c.style.position = 'absolute';
    c.style.imageRendering = 'pixelated';
    pane.appendChild(c);
    this.canvas = c;
    map.on('move resize zoomend viewreset', this.schedule, this);
    map.on('zoomstart', this.hide, this);
    this.schedule();
    return this;
  }
  onRemove(map: L.Map) {
    map.off('move resize zoomend viewreset', this.schedule, this);
    map.off('zoomstart', this.hide, this);
    cancelAnimationFrame(this.frame);
    this.canvas?.remove();
    this.canvas = null;
    return this;
  }

  private hide() { if (this.canvas) this.canvas.style.visibility = 'hidden'; }
  private schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  // The cells for zoom z: heat per 16 px cell, and per 32 px fog tile how far (in tiles) the
  // nearest driven cell is, for tiles up to 5 away.
  private cells(z: number): Cache {
    if (this.cache && this.cache.z === z) return this.cache;
    const c: Cache = { z, heat: new Map(), near: new Map(), seen: new Set() };
    this.addPath(c, this.pts, null);
    this.cache = c;
    return c;
  }

  // Lay the segments of pts (joined to `from`, the point before them) into c's heat, then grow the
  // fog's reach around every cell that became driven.
  private addPath(c: Cache, pts: L.LatLng[], from: L.LatLng | null) {
    const map = this._map;
    const { heat, near, seen, z } = c;
    const hot: number[] = [];
    const add = (gx: number, gy: number, v: number) => {
      const k = gx * KEY + gy, was = heat.get(k) ?? 0;
      heat.set(k, was + v);
      if (was < 1 && was + v >= 1) hot.push(k);
    };
    const step = G / 2;
    let prevLL = from, prev = from ? map.project(from, z) : null;
    for (const ll of pts) {
      const p = map.project(ll, z);
      if (prev && prevLL && prevLL.distanceTo(ll) <= JUMP_M) {
        const n = Math.ceil(prev.distanceTo(p) / step);
        for (let i = 1; i <= n; i++) {
          const x = (prev.x + ((p.x - prev.x) * i) / n) / G, y = (prev.y + ((p.y - prev.y) * i) / n) / G;
          const gx = Math.floor(x), gy = Math.floor(y);
          add(gx, gy, 1);
          add(gx + 1, gy, 0.3); add(gx - 1, gy, 0.3); add(gx, gy + 1, 0.3); add(gx, gy - 1, 0.3);
          add(gx + 1, gy + 1, 0.1); add(gx - 1, gy - 1, 0.1); add(gx + 1, gy - 1, 0.1); add(gx - 1, gy + 1, 0.1);
        }
      }
      prev = p; prevLL = ll;
    }
    const R = 5, per = F / G;
    for (const k of hot) {
      const fx = Math.floor(Math.floor(k / KEY) / per), fy = Math.floor((k % KEY) / per);
      const fk = fx * KEY + fy;
      if (seen.has(fk)) continue;
      seen.add(fk);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const d = Math.hypot(dx, dy);
        if (d > R) continue;
        const nk = (fx + dx) * KEY + (fy + dy);
        const cur = near.get(nk);
        if (cur == null || d < cur) near.set(nk, d);
      }
    }
  }

  private draw() {
    const map = this._map, c = this.canvas;
    if (!map || !c) return;
    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(size.x * dpr) || c.height !== Math.round(size.y * dpr)) {
      c.width = Math.round(size.x * dpr); c.height = Math.round(size.y * dpr);
      c.style.width = `${size.x}px`; c.style.height = `${size.y}px`;
    }
    L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
    c.style.visibility = 'visible';
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    if (this.pts.length < 2) return;
    const z = map.getZoom();
    const { heat, near } = this.cells(z);
    const o = map.getPixelBounds().min!;   // world px of the map's top-left corner

    if (this.fog) {
      const x0 = Math.floor(o.x / F), y0 = Math.floor(o.y / F);
      const x1 = Math.ceil((o.x + size.x) / F), y1 = Math.ceil((o.y + size.y) / F);
      for (let fy = y0; fy <= y1; fy++) for (let fx = x0; fx <= x1; fx++) {
        const d = near.get(fx * KEY + fy);
        const j = hash(fx, fy);
        let a: number;
        if (d == null) a = j < 0.12 ? 0.62 + j : 0.8;           // far: dark, the odd lighter tile
        else if (d <= 2) continue;                              // near the route: clear
        else a = Math.min(0.8, ((d - 2) / 3) * 0.8 * (0.6 + j * 0.65));
        ctx.fillStyle = `rgba(${FOG},${a.toFixed(3)})`;
        ctx.fillRect(fx * F - o.x, fy * F - o.y, F, F);
      }
    }

    const gx0 = Math.floor(o.x / G) - 1, gy0 = Math.floor(o.y / G) - 1;
    const gx1 = Math.ceil((o.x + size.x) / G), gy1 = Math.ceil((o.y + size.y) / G);
    const visible = (gx1 - gx0) * (gy1 - gy0) < heat.size;
    const paint = (k: number, v: number) => {
      if (v < LEVELS[0][0]) return;
      const gx = Math.floor(k / KEY), gy = k % KEY;
      if (gx < gx0 || gx > gx1 || gy < gy0 || gy > gy1) return;
      let lv = LEVELS[0];
      for (const l of LEVELS) if (v >= l[0]) lv = l;
      ctx.globalAlpha = lv[2];
      ctx.fillStyle = lv[1];
      ctx.fillRect(gx * G - o.x + 1, gy * G - o.y + 1, G - 1, G - 1);
    };
    if (visible) {
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) { const k = gx * KEY + gy; const v = heat.get(k); if (v) paint(k, v); }
    } else for (const [k, v] of heat) paint(k, v);
    ctx.globalAlpha = 1;
  }
}
