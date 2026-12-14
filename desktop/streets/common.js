// Street data shared by streets.js (main process), worker.js (coverage + route planning) and
// roads.py (region import, which writes the same tiles).
//
// Streets are kept as tiles of 0.1 x 0.1 degrees (about 11 x 8 km) in Documents/Rune/streets/tiles,
// one NDJSON file per tile. Line 1 is a header {"v":1,"src":"overpass"|"region:<id>","at":ms};
// every other line is one OSM way: [id, class, name, oneway, lat1, lon1, lat2, lon2, ...].
// A way that crosses tiles is written whole into each of them, so the graph joins up at tile edges
// once both tiles are loaded. oneway: 1 = along the points, -1 = against them, 0 = both ways.
const path = require('path');

const TILE = 0.1;
// Drivable classes, in the order of their class number. Service roads (driveways, parking aisles)
// are left out: they would swamp the coverage and nobody wardrives a car park on purpose.
const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'];
// Rough speeds (km/h) for driving-time estimates. Real traffic is slower; the planner only needs
// them to compare one way of getting somewhere with another.
const SPEED = [100, 80, 60, 50, 45, 40, 35, 15, 60, 50, 45, 40, 35];
// Motorways and trunk roads are used to get somewhere but are never targets of a plan.
const TRANSIT_ONLY = new Set([0, 1, 8, 9]);

const tileKey = (ty, tx) => `${ty}_${tx}`;
const tileOf = (lat, lon) => [Math.floor(lat / TILE), Math.floor(lon / TILE)];
/** Every tile key touching a box (south, west, north, east). */
function tilesIn(s, w, n, e) {
  const [y0, x0] = tileOf(s, w), [y1, x1] = tileOf(n, e);
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(tileKey(y, x));
  return out;
}
const tileBox = (key) => { const [y, x] = key.split('_').map(Number); return [y * TILE, x * TILE, (y + 1) * TILE, (x + 1) * TILE]; };
const tileFile = (dir, key) => path.join(dir, `${key}.ndjson`);

function metres(lat1, lon1, lat2, lon2) {
  const k = Math.PI / 180, x = (lon2 - lon1) * k * Math.cos(((lat1 + lat2) / 2) * k), y = (lat2 - lat1) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

const OVERPASS_CLASSES = CLASSES.join('|');
// Through roads (motorway to tertiary and their ramps): all a long route needs between its ends.
// Tiles kept with only these go in streets/tiles-major, a far smaller download than every street.
const MAJOR = new Set([0, 1, 2, 3, 4, 8, 9, 10, 11, 12]);
const MAJOR_CLASSES = CLASSES.filter((_, i) => MAJOR.has(i)).join('|');
const NEAR_DEG = 0.025; // every street within about 2.5 km of a stop

/** The tiles a route through these stops needs: `full` (every street) around each stop, and `major`
 *  (through roads) along the straight line between them, `pad` tiles either side of it. */
function routeTiles(points, pad = 1) {
  const full = new Set(), major = new Set();
  for (const [la, lo] of points) for (const k of tilesIn(la - NEAR_DEG, lo - NEAR_DEG, la + NEAR_DEG, lo + NEAR_DEG)) full.add(k);
  for (let i = 0; i + 1 < points.length; i++) {
    const [a0, b0] = points[i], [a1, b1] = points[i + 1];
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(a1 - a0), Math.abs(b1 - b0)) / (TILE / 4)));
    for (let j = 0; j <= steps; j++) {
      const [y, x] = tileOf(a0 + ((a1 - a0) * j) / steps, b0 + ((b1 - b0) * j) / steps);
      for (let dy = -pad; dy <= pad; dy++) for (let dx = -pad; dx <= pad; dx++) major.add(tileKey(y + dy, x + dx));
    }
  }
  for (const k of full) major.delete(k);
  return { full: [...full], major: [...major] };
}

module.exports = { TILE, CLASSES, SPEED, TRANSIT_ONLY, MAJOR, MAJOR_CLASSES, tileKey, tileOf, tilesIn, tileBox, tileFile, metres, OVERPASS_CLASSES, routeTiles };
