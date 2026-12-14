// The base map under every Leaflet map in Rune: the slate vector map (MapLibre, drawn as one Leaflet
// layer, so markers, tracks and tooltips stay Leaflet's) where WebGL works, else OpenStreetMap's
// image tiles, which each map darkens with its own CSS filter on the tile pane. The slate map sits in
// a pane of its own so that filter does not touch it.
import L from 'leaflet';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import 'maplibre-gl/dist/maplibre-gl.css';
import { NAVY, SLATE_ATTRIBUTION, slateImage, slateStyle } from './slate';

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
