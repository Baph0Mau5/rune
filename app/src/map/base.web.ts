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
}

let gl: boolean | null = null;
/** WebGL is there (MapLibre needs it). Asked once. */
export function hasWebGL(): boolean {
  if (gl == null) {
    try { const c = document.createElement('canvas'); gl = !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { gl = false; }
  }
  return gl;
}

/** Add the base map; true when it is the slate map. */
export function addBase(map: L.Map, opts: { keepBuffer?: number } = {}): boolean {
  if (hasWebGL()) {
    const pane = map.getPane('rune-slate') ?? map.createPane('rune-slate');
    pane.style.zIndex = '150';
    pane.style.pointerEvents = 'none';
    map.getContainer().style.background = NAVY;
    const layer = maplibreGL({ style: slateStyle(), pane: 'rune-slate', interactive: false, attributionControl: { customAttribution: SLATE_ATTRIBUTION } } as any).addTo(map);
    // Leaflet adds a layer only once the map has a view (some maps set theirs later), and the
    // MapLibre map exists only from then: hook its images up at that point.
    const wire = () => {
      const ml = layer.getMaplibreMap();
      if (!ml) return;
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
