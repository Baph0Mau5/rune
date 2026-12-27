// The base map under every Leaflet map in Rune: the slate vector map (MapLibre, drawn as one Leaflet
// layer, so markers, tracks and tooltips stay Leaflet's) where WebGL works, else OpenStreetMap's
// image tiles, which each map darkens with its own CSS filter on the tile pane. The slate map sits in
// a pane of its own so that filter does not touch it.
import L from 'leaflet';
import { maplibreGL, MaplibreGL as MaplibreGLClass } from '@maplibre/maplibre-gl-leaflet';
import 'maplibre-gl/dist/maplibre-gl.css';
import { NAVY, SLATE_ATTRIBUTION, slateImage, slateStyle } from './slate';

// maplibre-gl-leaflet 0.1.4 runs _transitionEnd (after every zoom animation and resize) in the next
// animation frame without checking the layer is still on a map. When a page closes its map in that
// frame, this._map is null and getZoom throws. Same body, skipped once the layer is gone.
const MaplibreGL = MaplibreGLClass as any;
if (MaplibreGL && !MaplibreGL.prototype._runeGuarded) {
  MaplibreGL.prototype._runeGuarded = true;
  MaplibreGL.prototype._transitionEnd = function () {
    L.Util.requestAnimFrame(function (this: any) {
      if (!this._map || !this._glMap) return;
      const zoom = this._map.getZoom();
      const center = this._map.getCenter();
      const offset = this._map.latLngToContainerPoint(this._map.getBounds().getNorthWest());
      this._resizeContainer();
      L.DomUtil.setTransform(this._glMap._actualCanvas, offset, 1);
      this._glMap.once('moveend', () => { if (this._map) this._zoomEnd(); });
      this._glMap.jumpTo({ center, zoom: zoom - 1 });
    }, this);
  };
  // Its _pinchZoom (every touch-pinch step) also calls jumpTo with no checks. When the GL map has
  // no size yet (a History map pinched before its first resize) MapLibre's view matrix cannot be
  // inverted and _calcMatrices throws "reading '0'", which took down the page on 2026-12-24.
  // Size the GL map first, skip the step if it is still empty; zoomend re-syncs it either way.
  MaplibreGL.prototype._pinchZoom = function () {
    if (!this._map || !this._glMap) return;
    const tr = this._glMap.transform;
    if (tr && (!tr.width || !tr.height)) { this._resizeContainer?.(); this._glMap.resize(); }
    if (tr && (!tr.width || !tr.height)) return;
    const zoom = this._map.getZoom();
    if (!Number.isFinite(zoom)) return;
    try { this._glMap.jumpTo({ zoom: zoom - 1, center: this._map.getCenter() }); } catch { /* re-synced on zoomend */ }
  };
  // _update (every move and redraw) reaches the same jumpTo through _transformGL. A run map in the
  // drive review or History updated before its first layout throws the same "reading '0'" (seen
  // 2026-12-24 at the end of a drive). Same check; the next update draws it once it has a size.
  const transformGL = MaplibreGL.prototype._transformGL;
  if (typeof transformGL === 'function') MaplibreGL.prototype._transformGL = function (this: any, gl: any) {
    if (!this._map || !gl) return;
    const tr = gl.transform;
    if (tr && (!tr.width || !tr.height)) { this._resizeContainer?.(); gl.resize(); }
    if (tr && (!tr.width || !tr.height)) return;
    try { return transformGL.call(this, gl); } catch { /* drawn on the next update */ }
  };
}

// Leaflet 1.9.4's canvas renderer can run a queued redraw after the map that owned it closed (a page
// switch mid-animation): _ctx is gone by then and _clear throws "reading 'save'". Skip those frames.
const Canvas = (L as any).Canvas;
if (Canvas && !Canvas.prototype._runeGuarded) {
  Canvas.prototype._runeGuarded = true;
  for (const name of ['_redraw', '_update', '_updatePaths']) {
    const orig = Canvas.prototype[name];
    if (typeof orig === 'function') Canvas.prototype[name] = function (this: any, ...args: any[]) { if (!this._ctx || !this._map) { this._redrawRequest = null; return; } return orig.apply(this, args); };
  }
}

let gl: boolean | null = null;
/** WebGL is there (MapLibre needs it). Asked once. */
export function hasWebGL(): boolean {
  if (gl == null) {
    try { const c = document.createElement('canvas'); gl = !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { gl = false; }
  }
  return gl;
}

// maplibre-gl-leaflet redraws on a delay (zoom, pan, resize) and does not check that the layer is still on a map: a
// page that closed its map (leaving Drive > Live) then logged "Cannot read properties of null (reading 'getZoom')".
// Its redraw methods skip when the layer has no map any more. Patched once, on the plugin's own prototype.
let guarded = false;
function guardRedraws(layer: object) {
  if (guarded) return;
  guarded = true;
  const proto = Object.getPrototypeOf(layer) as Record<string, any>;
  for (const name of ['_update', '_transformGL', '_pinchZoom', '_zoomStart', '_zoomEnd', '_animateZoom', '_resize']) {
    const f = proto[name];
    if (typeof f === 'function') proto[name] = function (this: { _map?: unknown }, ...a: unknown[]) { return this._map ? f.apply(this, a) : undefined; };
  }
}

/** Add the base map; true when it is the slate map. */
export function addBase(map: L.Map, opts: { keepBuffer?: number } = {}): boolean {
  if (hasWebGL()) {
    const pane = map.getPane('rune-slate') ?? map.createPane('rune-slate');
    pane.style.zIndex = '150';
    pane.style.pointerEvents = 'none';
    map.getContainer().style.background = NAVY;
    const made = maplibreGL({ style: slateStyle(), pane: 'rune-slate', interactive: false, attributionControl: { customAttribution: SLATE_ATTRIBUTION } } as any);
    guardRedraws(made);
    const layer = made.addTo(map);
    // Leaflet adds a layer only once the map has a view (some maps set theirs later), and the
    // MapLibre map exists only from then: hook its images up at that point.
    const wire = () => {
      const ml = layer.getMaplibreMap();
      if (!ml) return;
      // MapLibre logs every failed tile or glyph fetch as console.error(e.error), which lands in
      // rune.log as "[object Object]" (several per dropout on a phone link). A missing tile just
      // stays blank and is fetched again on the next move, so keep one short line a minute instead.
      let lastErr = 0;
      ml.on('error', (e: any) => {
        const err = e?.error;
        if (err?.name === 'AbortError') return;
        const now = Date.now();
        if (now - lastErr < 60_000) return;
        lastErr = now;
        console.error(`[slate] ${err?.status ? `HTTP ${err.status} ` : ''}${err?.message ?? String(err)}${err?.url ? ` ${err.url}` : ''}`);
      });
      ml.on('styleimagemissing', (e: any) => {
        const im = slateImage(e.id);
        if (im && !ml.hasImage(e.id)) ml.addImage(e.id, { width: im.width, height: im.height, data: im.data }, im.opts);
      });
    };
    if (layer.getMaplibreMap()) wire(); else layer.once('add', wire);
    return true;
  }
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors', ...(opts.keepBuffer ? { keepBuffer: opts.keepBuffer, updateWhenZooming: false } : {}) }).addTo(map);
  return false;
}
