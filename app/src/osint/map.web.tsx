// SIGINT map (desktop/web): Leaflet for the tiles and routes, and one canvas of our own on top for
// the points (a few hundred thousand: too many for map markers): the heat map, a dot per sighting
// coloured by kind, rings for search matches, and every sighting of the selected signal.
// The base map comes from OpenFreeMap (map/base.web.ts), so that server sees which area the map shows.
import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBase } from '../map/base.web';
import { KIND_COLOR, KINDS, Layers, OsintData } from './store';
import { MapHidden, usePrivacy } from '../privacy';
import { accA } from '../ui';
import { addTowerLayer } from '../map/towers.web';

type Props = { data: OsintData | null; layers: Layers; matches: number[]; selected: number | null; sightings: number[]; onSelect: (i: number | null) => void };

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.osint-map .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.7) contrast(.9) saturate(.6)}
.osint-map{background:#05070a}.osint-map .leaflet-control-attribution{background:rgba(0,0,0,.6);color:#9aa}
.osint-map .leaflet-control-attribution a{color:#C8FF2E}`;
  document.head.appendChild(s);
}

// Web Mercator in 0..1, once per point (a redraw only scales and shifts), and the points of each kind.
function mercator(d: OsintData) {
  const n = d.lat.length, mx = new Float64Array(n), my = new Float64Array(n);
  const count = KINDS.map(() => 0);
  for (let i = 0; i < n; i++) {
    const s = Math.sin((Math.max(-85, Math.min(85, d.lat[i])) * Math.PI) / 180);
    mx[i] = (d.lon[i] + 180) / 360;
    my[i] = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    count[d.kind[i]]++;
  }
  const byKind = count.map((c) => new Uint32Array(c)), fill = KINDS.map(() => 0);
  for (let i = 0; i < n; i++) byKind[d.kind[i]][fill[d.kind[i]]++] = i;
  return { mx, my, byKind };
}
type Merc = ReturnType<typeof mercator>;

// The canvas covers the view plus this much on every side, so a drag shows points already drawn.
const PAD = 0.35;
// The heat map is a blur: worked out at half resolution, then scaled up.
const HEAT_RES = 0.5;
// Redraw this long after the map comes to rest, unless it moves again (a run of wheel steps).
const SETTLE_MS = 120;

// Heat colours, low to high: navy, blue, cyan, lime, yellow, red.
const PALETTE = (() => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 1;
  const g = c.getContext('2d')!; const gr = g.createLinearGradient(0, 0, 256, 0);
  [[0, '#001060'], [0.25, '#0050ff'], [0.45, '#00e5ff'], [0.65, '#C8FF2E'], [0.82, '#ffe000'], [1, '#ff2040']].forEach(([o, col]) => gr.addColorStop(o as number, col as string));
  g.fillStyle = gr; g.fillRect(0, 0, 256, 1);
  return g.getImageData(0, 0, 256, 1).data;
})();
const STAMP_R = 16;

function OsintMapInner(p: Props) {
  const el = useRef<any>(null);
  const mapRef = useRef<L.Map | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const merc = useRef<Merc | null>(null);
  const canvasBounds = useRef<L.LatLngBounds | null>(null);
  const routesRef = useRef<L.LayerGroup | null>(null);
  const props = useRef(p);
  props.current = p;
  const fitted = useRef(false);
  const draw = useRef<() => void>(() => {});

  useEffect(() => {
    addStyle();
    const node: HTMLElement = el.current;
    if (!node) return;
    node.classList.add('osint-map');
    // Smooth controls: quarter-level zoom steps, a gentler wheel, inertia after a drag.
    const map = L.map(node, {
      zoomControl: true, attributionControl: true, preferCanvas: true,
      zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 60, wheelDebounceTime: 25,
      inertia: true, inertiaDeceleration: 2500, easeLinearity: 0.2, maxZoom: 19,
    }).setView([20, 0], 2);
    addBase(map, { keepBuffer: 4 });
    routesRef.current = L.layerGroup().addTo(map);
    // The points live in a map pane of their own: Leaflet moves it with the tiles while you drag, and
    // scales it along with the zoom animation (like an image overlay); it is drawn again only when
    // the map comes to rest, so dragging and zooming never wait for 200k points.
    const pane = map.createPane('osint');
    pane.style.zIndex = '450';
    pane.style.pointerEvents = 'none';
    const canvas = L.DomUtil.create('canvas', 'leaflet-zoom-animated', pane) as HTMLCanvasElement;
    canvas.style.position = 'absolute';
    canvasRef.current = canvas;
    mapRef.current = map;
    const offTowers = addTowerLayer(map, 'sigint', { control: false });   // its switch is in the layer row (views.tsx)

    let queued = false, settle: any = null;
    const redraw = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; paint(); }); };
    draw.current = redraw;
    map.on('movestart zoomstart', () => { clearTimeout(settle); settle = null; });
    map.on('moveend', () => { clearTimeout(settle); settle = setTimeout(redraw, SETTLE_MS); });
    map.on('resize viewreset', redraw);
    map.on('zoomanim', (e: any) => {
      const b = canvasBounds.current;
      if (!b) return;
      const offset = (map as any)._latLngBoundsToNewLayerBounds(b, e.zoom, e.center).min;
      L.DomUtil.setTransform(canvas, offset, map.getZoomScale(e.zoom));
    });
    map.on('click', (e: L.LeafletMouseEvent) => {
      const hit = nearest(e.containerPoint.x, e.containerPoint.y);
      props.current.onSelect(hit);
    });
    const ro = new ResizeObserver(() => { map.invalidateSize(); redraw(); });
    ro.observe(node);
    return () => { offTowers(); ro.disconnect(); map.remove(); mapRef.current = null; };
  }, []);

  // Container position of point i at the current view.
  const view = () => {
    const map = mapRef.current!;
    const scale = 256 * Math.pow(2, map.getZoom());
    const o = map.project(map.containerPointToLatLng([0, 0]), map.getZoom());
    return { scale, ox: o.x, oy: o.y };
  };

  function nearest(x: number, y: number): number | null {
    const { data, layers } = props.current;
    const m = merc.current;
    if (!data || !m || !mapRef.current) return null;
    const { scale, ox, oy } = view();
    let best = -1, bd = 10 * 10;
    for (let i = 0; i < data.kind.length; i++) {
      if (!layers[KINDS[data.kind[i]]]) continue;
      const dx = m.mx[i] * scale - ox - x, dy = m.my[i] * scale - oy - y, dd = dx * dx + dy * dy;
      if (dd < bd) { bd = dd; best = i; }
    }
    return best >= 0 ? best : null;
  }

  function paint() {
    const map = mapRef.current, canvas = canvasRef.current, m = merc.current;
    if (!map || !canvas) return;
    const size = map.getSize(), dpr = window.devicePixelRatio || 1;
    const px0 = Math.round(size.x * PAD), py0 = Math.round(size.y * PAD);
    const W = size.x + 2 * px0, H = size.y + 2 * py0;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    }
    // Back in place, unscaled, over the view plus the margin.
    L.DomUtil.setTransform(canvas, map.containerPointToLayerPoint([-px0, -py0]), 1);
    canvasBounds.current = L.latLngBounds(map.containerPointToLatLng([-px0, H - py0]), map.containerPointToLatLng([W - px0, -py0]));
    const g = canvas.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const { data, layers, matches, selected, sightings } = props.current;
    if (!data || !m) return;
    const v0 = view();
    const scale = v0.scale, ox = v0.ox - px0, oy = v0.oy - py0; // canvas pixels = container pixels + the margin
    const on = KINDS.map((k) => layers[k]);
    // Heat: count visible points per 4 px cell, stamp a soft disc per cell (log-scaled), colour it.
    if (layers.heat) {
      const CELL = 4, cw = Math.ceil(W / CELL) + 1, ch = Math.ceil(H / CELL) + 1, bins = new Float32Array(cw * ch);
      const hw = Math.ceil(W * HEAT_RES), hh = Math.ceil(H * HEAT_RES), sr = STAMP_R * HEAT_RES;
      let max = 0;
      const mx = m.mx, my = m.my;
      for (let ki = 0; ki < KINDS.length; ki++) if (on[ki]) { const idx = m.byKind[ki]; for (let j = 0; j < idx.length; j++) {
        const i = idx[j], x = mx[i] * scale - ox, y = my[i] * scale - oy;
        if (x < -STAMP_R || y < -STAMP_R || x > W + STAMP_R || y > H + STAMP_R) continue;
        const b = Math.max(0, Math.min(ch - 1, Math.floor(y / CELL))) * cw + Math.max(0, Math.min(cw - 1, Math.floor(x / CELL)));
        if (++bins[b] > max) max = bins[b];
      } }
      if (max > 0) {
        // One pixel per cell (alpha = log-scaled count), scaled up into the half-resolution canvas
        // through a blur: one GPU pass instead of a soft disc stamped per cell.
        const grid = document.createElement('canvas'); grid.width = cw; grid.height = ch;
        const gg = grid.getContext('2d')!, gi = gg.createImageData(cw, ch), gp = gi.data;
        const lmax = Math.log(1 + max);
        for (let b = 0; b < bins.length; b++) if (bins[b]) gp[b * 4 + 3] = Math.round(255 * Math.max(0.08, Math.log(1 + bins[b]) / lmax));
        gg.putImageData(gi, 0, 0);
        const off = document.createElement('canvas'); off.width = hw; off.height = hh;
        const og = off.getContext('2d')!;
        og.filter = `blur(${Math.round(sr * 0.6)}px)`;
        og.imageSmoothingEnabled = true;
        og.drawImage(grid, 0, 0, cw * CELL * HEAT_RES, ch * CELL * HEAT_RES);
        og.filter = 'none';
        const img = og.getImageData(0, 0, hw, hh), px = img.data;
        // Scale to the densest spot on screen (it reaches red), with a curve so quiet streets still show.
        let top = 0;
        for (let k = 3; k < px.length; k += 4) if (px[k] > top) top = px[k];
        const curve = new Uint8Array(256);
        for (let x = 1; x < 256; x++) curve[x] = Math.min(255, Math.round(255 * Math.pow(x / Math.max(1, top), 0.55)));
        for (let k = 3; k < px.length; k += 4) {
          const a0 = px[k];
          if (!a0) continue;
          const a = curve[a0], c = a * 4;
          px[k - 3] = PALETTE[c]; px[k - 2] = PALETTE[c + 1]; px[k - 1] = PALETTE[c + 2]; px[k] = Math.min(255, a * 1.3 + 25) * 0.82;
        }
        og.putImageData(img, 0, 0);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.imageSmoothingEnabled = true;
        g.drawImage(off, 0, 0, W, H);
      }
    }
    // Dots, one colour per kind. Zoomed out they would only cover the heat map: small, and fewer.
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const z = map.getZoom();
    const dot = z >= 16 ? 4 : z >= 13 ? 3 : 2;
    if (!(layers.heat && z < 12)) {
      KINDS.forEach((k, ki) => {
        if (!on[ki]) return;
        g.fillStyle = KIND_COLOR[k];
        for (const i of m.byKind[ki]) {
          const x = m.mx[i] * scale - ox, y = m.my[i] * scale - oy;
          if (x < -4 || y < -4 || x > W + 4 || y > H + 4) continue;
          g.fillRect(x - dot / 2, y - dot / 2, dot, dot);
        }
      });
    }
    // Search matches: white rings. The selected signal: every sighting ringed in yellow, the picked one larger.
    const ring = (i: number, r: number, col: string, w: number) => {
      const x = m.mx[i] * scale - ox, y = m.my[i] * scale - oy;
      if (x < -r || y < -r || x > W + r || y > H + r) return;
      g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    };
    for (const i of matches) ring(i, 6, 'rgba(255,255,255,0.9)', 1.5);
    for (const i of sightings) ring(i, 7, '#ffe000', 2);
    if (selected != null) { ring(selected, 11, '#000', 4); ring(selected, 11, '#ffe000', 2.5); }
  }

  // New data: project it once, draw the routes, fit the view to where the drives were.
  useEffect(() => {
    const d = p.data, map = mapRef.current;
    merc.current = d ? mercator(d) : null;
    if (map && d && !fitted.current && d.lat.length) {
      // The middle 98% of points, so one bad GPS fix far away does not zoom the map out to the world.
      const lats = Float64Array.from(d.lat).sort(), lons = Float64Array.from(d.lon).sort();
      const q = (a: Float64Array, f: number) => a[Math.min(a.length - 1, Math.floor(a.length * f))];
      map.fitBounds([[q(lats, 0.01), q(lons, 0.01)], [q(lats, 0.99), q(lons, 0.99)]], { padding: [20, 20] });
      fitted.current = true;
    }
    draw.current();
  }, [p.data]);

  useEffect(() => {
    const g = routesRef.current;
    if (!g) return;
    g.clearLayers();
    if (p.data && p.layers.routes) for (const r of p.data.routes) L.polyline(r, { color: '#ffffff', weight: 2, opacity: 0.55 }).addTo(g);
  }, [p.data, p.layers.routes]);

  // A repaint redraws every point (a few hundred ms on the uConsole): an empty list passed again as a
  // new array is the same list, so it does not count as a change.
  const none = (a: number[]) => (a.length ? a : 0);
  useEffect(() => { draw.current(); }, [p.layers, none(p.matches), none(p.sightings), p.selected]); // eslint-disable-line react-hooks/exhaustive-deps

  // Picked in the results list: centre on it.
  useEffect(() => {
    const map = mapRef.current, d = p.data;
    if (map && d && p.selected != null) {
      const ll = L.latLng(d.lat[p.selected], d.lon[p.selected]);
      if (!map.getBounds().pad(-0.15).contains(ll)) map.setView(ll, Math.max(map.getZoom(), 16));
    }
  }, [p.selected]); // eslint-disable-line react-hooks/exhaustive-deps

  return <View ref={el} style={{ flex: 1, minHeight: 80, borderWidth: 2, borderColor: accA(0.35) }} />;
}

// Privacy mode (privacy.tsx) covers the map.
export function OsintMap(p: React.ComponentProps<typeof OsintMapInner>) {
  return usePrivacy() ? <MapHidden fill /> : <OsintMapInner {...p} />;
}
