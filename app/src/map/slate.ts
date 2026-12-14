// The slate map style (approved board, 2026-12-09): a navy monochrome ground, lit-edge buildings
// with a drop shadow, halftone black water, quiet roads and boxed place labels. Vector tiles in the
// OpenMapTiles layout from OpenFreeMap (free, no key), so that server sees which area the map shows.
// The board's contour lines are left out: OpenFreeMap has no elevation layer.
export const SLATE_ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
export const NAVY = '#0B1525';

export function slateStyle(): any {
  const name = ['upcase', ['coalesce', ['get', 'name:en'], ['get', 'name']]];
  const line = (id: string, classes: string[], color: string, widths: number[], minzoom = 0) => ({
    id, type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom,
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], ...widths] },
  });
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'ground', type: 'background', paint: { 'background-color': NAVY } },
      { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': '#0D192B' } },
      { id: 'landcover', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'grass']]], paint: { 'fill-color': '#0D182A' } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': '#030509' } },
      { id: 'water-dots', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-pattern': 'rune-halftone' } },
      { id: 'water-edge', type: 'line', source: 'omt', 'source-layer': 'water', paint: { 'line-color': '#24344F', 'line-width': 1 } },
      { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', paint: { 'line-color': '#030509', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 4] } },
      line('road-minor', ['minor', 'service', 'track'], '#18263D', [13, 0.5, 17, 6], 13),
      line('road-major', ['primary', 'secondary', 'tertiary', 'trunk'], '#22344F', [9, 0.6, 17, 10]),
      line('road-motorway', ['motorway'], '#2E4265', [7, 0.8, 17, 12]),
      { id: 'building-shadow', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': '#04070D', 'fill-translate': [3, 3] } },
      { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': '#15233A' } },
      { id: 'building-edge', type: 'line', source: 'omt', 'source-layer': 'building', minzoom: 15, paint: { 'line-color': '#5B7194', 'line-width': 0.7, 'line-opacity': 0.7 } },
      { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 15,
        layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 9, 'text-letter-spacing': 0.15 },
        paint: { 'text-color': '#7F92B2', 'text-halo-color': NAVY, 'text-halo-width': 1.5 } },
      { id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village', 'suburb', 'neighbourhood']]],
        layout: { 'text-field': name, 'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-letter-spacing': 0.2,
          'icon-image': 'rune-labelbox', 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 6, 3, 6] },
        paint: { 'text-color': '#E9E7EF' } },
    ],
  };
}

/** The style's two images, made here: the halftone dot for water and the stretchable label box. */
export function slateImage(id: string): { width: number; height: number; data: Uint8Array; opts?: any } | null {
  if (id === 'rune-halftone') {
    const n = 8, d = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (Math.hypot(x - 3.5, y - 3.5) < 1.3) d.set([46, 62, 92, 255], (y * n + x) * 4);
    return { width: n, height: n, data: d };
  }
  if (id === 'rune-labelbox') {
    const n = 12, d = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const edge = x === 0 || y === 0 || x === n - 1 || y === n - 1;
      d.set(edge ? [120, 138, 168, 255] : [8, 13, 24, 235], (y * n + x) * 4);
    }
    return { width: n, height: n, data: d, opts: { stretchX: [[2, 10]], stretchY: [[2, 10]], content: [2, 2, 10, 10] } };
  }
  return null;
}
