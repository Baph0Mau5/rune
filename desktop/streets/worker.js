// Street coverage and route planning, in a worker thread so the window never stalls.
//
// Coverage: the streets of the tiles in view are cut into segments between junctions. Every driven
// path (tracks and the positions in the logs, with times; osint.js trails()) is walked in 8 m steps
// and each step is matched to the nearest street piece within 18 m that runs the same way (within
// 35 degrees). A segment counts as driven when at least half its length was matched; "last driven"
// is the time by which half of it had been driven most recently.
//
// Planning: greedy. From the start, Dijkstra over the street graph (one-way streets respected) finds
// how far every street is; the next street to drive is the one with the best worth per second of
// driving (never-driven streets are worth most, then the longest-unvisited), as long as there is
// still time to get back to the start. Repeat until the budget is spent, then drive home.
const fs = require('fs');
const { parentPort } = require('worker_threads');
const { CLASSES, SPEED, TRANSIT_ONLY, MAJOR, tilesIn, tileFile, metres } = require('./common');

const DAY = 86400000;
const MATCH_M = 18, BEARING_DEG = 35, STEP_M = 8, PIECE_M = 40, CELL_M = 40;
const MAX_VIEW_TILES = 36, MAX_PLAN_KM = 15;

// ---------- tiles ----------

const tiles = new Map(); // "<folder>/<key>" -> { ways, src, at } | null (no file)
function loadTile(dir, key) {
  const ck = `${dir}/${key}`;
  if (tiles.has(ck)) { const v = tiles.get(ck); tiles.delete(ck); tiles.set(ck, v); return v; }
  let v = null;
  try {
    const lines = fs.readFileSync(tileFile(dir, key), 'utf8').split('\n');
    const head = JSON.parse(lines[0]);
    const ways = [];
    for (let i = 1; i < lines.length; i++) if (lines[i]) { try { ways.push(JSON.parse(lines[i])); } catch { /* a cut-off last line */ } }
    v = { ways, src: head.src, at: head.at };
  } catch { v = null; }
  tiles.set(ck, v);
  while (tiles.size > 400) tiles.delete(tiles.keys().next().value);
  return v;
}

// ---------- segments ----------

// Ways of these tiles (each once) cut at junctions. Coordinates go into one Float64Array.
// majorKeys: tiles of which only the through roads are wanted (the middle of a long route), from the
// full tile when there is one, else from the through-roads-only tile in majorDir.
function buildSegments(dir, keys, majorKeys = [], majorDir = null) {
  const ways = new Map();
  const missing = [];
  for (const k of keys) {
    const t = loadTile(dir, k);
    if (!t) { missing.push(k); continue; }
    for (const w of t.ways) ways.set(w[0], w);
  }
  for (const k of majorKeys) {
    const t = loadTile(dir, k) ?? (majorDir ? loadTile(majorDir, k) : null);
    if (!t) { missing.push(k); continue; }
    for (const w of t.ways) if (MAJOR.has(w[1]) && !ways.has(w[0])) ways.set(w[0], w);
  }
  const uses = new Map();
  const ck = (lat, lon) => `${lat},${lon}`;
  for (const w of ways.values()) {
    const n = (w.length - 4) / 2;
    for (let i = 0; i < n; i++) {
      const key = ck(w[4 + 2 * i], w[5 + 2 * i]);
      uses.set(key, (uses.get(key) ?? 0) + (i === 0 || i === n - 1 ? 2 : 1));
    }
  }
  const segs = []; // { way, cls, name, ow, start, n (points), len, a, b }
  const pts = [];
  for (const w of ways.values()) {
    const n = (w.length - 4) / 2;
    if (n < 2) continue;
    let from = 0;
    for (let i = 1; i < n; i++) {
      const key = ck(w[4 + 2 * i], w[5 + 2 * i]);
      if (i === n - 1 || uses.get(key) >= 2) {
        const start = pts.length / 2;
        let len = 0;
        for (let j = from; j <= i; j++) {
          pts.push(w[4 + 2 * j], w[5 + 2 * j]);
          if (j > from) len += metres(w[2 + 2 * j], w[3 + 2 * j], w[4 + 2 * j], w[5 + 2 * j]);
        }
        segs.push({ way: w[0], cls: w[1], name: w[2] || '', ow: w[3], start, n: i - from + 1, len,
          a: ck(w[4 + 2 * from], w[5 + 2 * from]), b: key });
        from = i;
      }
    }
  }
  return { segs, pts: Float64Array.from(pts), missing };
}

// ---------- matching driven paths to segments ----------

let trails = [];      // Float64Array of lat, lon, t per path
let trailsVersion = 0;

function coverageOf(area) {
  const { segs, pts } = area;
  if (!segs.length) return;
  // Local flat metres around the area's middle.
  let lat0 = 0, lon0 = 0;
  for (let i = 0; i < pts.length; i += 2) { lat0 += pts[i]; lon0 += pts[i + 1]; }
  lat0 /= pts.length / 2; lon0 /= pts.length / 2;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  const X = (lon) => (lon - lon0) * kx, Y = (lat) => (lat - lat0) * ky;
  // Pieces of at most PIECE_M along every segment, in a grid.
  const px1 = [], py1 = [], px2 = [], py2 = [], pseg = [], plen = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  segs.forEach((s, si) => {
    s.pieces = [];
    for (let j = 0; j < s.n - 1; j++) {
      const i = (s.start + j) * 2;
      const ax = X(pts[i + 1]), ay = Y(pts[i]), bx = X(pts[i + 3]), by = Y(pts[i + 2]);
      const d = Math.hypot(bx - ax, by - ay);
      const parts = Math.max(1, Math.ceil(d / PIECE_M));
      for (let p = 0; p < parts; p++) {
        const f1 = p / parts, f2 = (p + 1) / parts;
        s.pieces.push(px1.length);
        px1.push(ax + (bx - ax) * f1); py1.push(ay + (by - ay) * f1); px2.push(ax + (bx - ax) * f2); py2.push(ay + (by - ay) * f2);
        pseg.push(si); plen.push(d / parts);
      }
      minX = Math.min(minX, ax, bx); minY = Math.min(minY, ay, by); maxX = Math.max(maxX, ax, bx); maxY = Math.max(maxY, ay, by);
    }
  });
  const grid = new Map();
  const cell = (x, y) => `${Math.floor(x / CELL_M)}:${Math.floor(y / CELL_M)}`;
  for (let p = 0; p < px1.length; p++) {
    const mx = (px1[p] + px2[p]) / 2, my = (py1[p] + py2[p]) / 2, key = cell(mx, my);
    (grid.get(key) ?? grid.set(key, []).get(key)).push(p);
  }
  const last = new Float64Array(px1.length);
  const cosB = Math.cos((BEARING_DEG * Math.PI) / 180);
  const pad = MATCH_M + PIECE_M;
  for (const tr of trails) {
    for (let i = 3; i < tr.length; i += 3) {
      const ax = X(tr[i - 2]), ay = Y(tr[i - 3]), bx = X(tr[i + 1]), by = Y(tr[i]);
      const t1 = tr[i - 1], t2 = tr[i + 2];
      if ((ax < minX - pad && bx < minX - pad) || (ax > maxX + pad && bx > maxX + pad) || (ay < minY - pad && by < minY - pad) || (ay > maxY + pad && by > maxY + pad)) continue;
      const d = Math.hypot(bx - ax, by - ay);
      if (d < 3 || d > 150 || (t1 && t2 && t2 - t1 > 120000)) continue;
      const ux = (bx - ax) / d, uy = (by - ay) / d;
      const steps = Math.max(1, Math.round(d / STEP_M));
      for (let k = 0; k <= steps; k++) {
        const f = k / steps, x = ax + (bx - ax) * f, y = ay + (by - ay) * f, t = t1 + (t2 - t1) * f;
        const cx = Math.floor(x / CELL_M), cy = Math.floor(y / CELL_M);
        let best = -1, bestD = MATCH_M;
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
          const list = grid.get(`${gx}:${gy}`);
          if (!list) continue;
          for (const p of list) {
            const ex = px2[p] - px1[p], ey = py2[p] - py1[p], el = Math.hypot(ex, ey) || 1;
            if (Math.abs((ex * ux + ey * uy) / el) < cosB) continue; // runs another way
            let q = ((x - px1[p]) * ex + (y - py1[p]) * ey) / (el * el);
            q = q < 0 ? 0 : q > 1 ? 1 : q;
            const dd = Math.hypot(x - (px1[p] + ex * q), y - (py1[p] + ey * q));
            if (dd < bestD) { bestD = dd; best = p; }
          }
        }
        if (best >= 0 && t > last[best]) last[best] = t || 1;
      }
    }
  }
  // Per segment: share driven and when half of it had last been driven.
  for (const s of segs) {
    let hit = 0;
    const done = [];
    for (const p of s.pieces) if (last[p]) { hit += plen[p]; done.push(p); }
    s.frac = s.len ? Math.min(1, hit / s.len) : 0;
    s.last = 0;
    if (s.frac >= 0.5) {
      done.sort((a, b) => last[b] - last[a]);
      let acc = 0;
      for (const p of done) { acc += plen[p]; if (acc >= s.len / 2) { s.last = last[p]; break; } }
    }
    delete s.pieces;
  }
}

// ---------- coverage for the map ----------

const BUCKETS = [30, 90, 180, 365]; // days: <30, 30-90, 90-180, 180-365, >365; then 'never'
const bucketOf = (s, now) => {
  if (!s.last) return 5;
  const d = (now - s.last) / DAY;
  let b = 0;
  while (b < BUCKETS.length && d >= BUCKETS[b]) b++;
  return b; // 0..4
};

let viewCache = null; // { key, result }
function coverage({ dir, bbox }) {
  const [s, w, n, e] = bbox;
  const keys = tilesIn(s, w, n, e);
  if (keys.length > MAX_VIEW_TILES) return { tooBig: true, tiles: keys.length };
  const cacheKey = `${keys.join(',')}|${trailsVersion}`;
  if (viewCache && viewCache.key === cacheKey) return viewCache.result;
  const area = buildSegments(dir, keys);
  coverageOf(area);
  const now = Date.now();
  const { segs, pts } = area;
  // Flat arrays for the page: coordinates as Float32 pairs, an offset per segment.
  const off = new Uint32Array(segs.length + 1), coords = new Float32Array(segs.reduce((a, x) => a + x.n * 2, 0));
  const last = new Float64Array(segs.length), bucket = new Uint8Array(segs.length), cls = new Uint8Array(segs.length), names = [];
  const km = [0, 0, 0, 0, 0, 0];
  let o = 0;
  segs.forEach((x, i) => {
    off[i] = o;
    for (let j = 0; j < x.n * 2; j++) coords[o++] = pts[x.start * 2 + j];
    last[i] = x.last; bucket[i] = bucketOf(x, now); cls[i] = x.cls; names.push(x.name);
    if (!TRANSIT_ONLY.has(x.cls)) km[bucket[i]] += x.len / 1000;
  });
  off[segs.length] = o;
  const result = { tiles: keys.length, missing: area.missing, off, coords, last, bucket, cls, names, km, at: now };
  viewCache = { key: cacheKey, result };
  return result;
}

// ---------- planning ----------

class Heap { // min-heap of [cost, node]
  constructor() { this.c = []; this.n = []; }
  get size() { return this.c.length; }
  push(c, n) {
    const C = this.c, N = this.n; let i = C.length; C.push(c); N.push(n);
    while (i > 0) { const p = (i - 1) >> 1; if (C[p] <= c) break; C[i] = C[p]; N[i] = N[p]; i = p; }
    C[i] = c; N[i] = n;
  }
  pop() {
    const C = this.c, N = this.n, top = N[0], lc = C.pop(), ln = N.pop();
    if (C.length) {
      let i = 0; const len = C.length;
      for (;;) {
        let l = 2 * i + 1; if (l >= len) break;
        if (l + 1 < len && C[l + 1] < C[l]) l++;
        if (C[l] >= lc) break;
        C[i] = C[l]; N[i] = N[l]; i = l;
      }
      C[i] = lc; N[i] = ln;
    }
    return top;
  }
}

function plan({ dir, start, budget, mode, freshDays, loop, highways, allowMissing }) {
  const kmBudget = mode === 'km' ? budget : (budget / 60) * 35;
  const R = Math.min(MAX_PLAN_KM, Math.max(1.5, (loop ? kmBudget / 2.4 : kmBudget * 0.8))) * 1000;
  const dLat = R / 110540, dLon = R / (111320 * Math.cos((start[0] * Math.PI) / 180));
  const keys = tilesIn(start[0] - dLat, start[1] - dLon, start[0] + dLat, start[1] + dLon);
  const area = buildSegments(dir, keys);
  if (area.missing.length && !allowMissing) return { missing: area.missing, tiles: keys.length };
  coverageOf(area);
  const { segs, pts } = area;
  if (!segs.length) return { error: 'There are no streets loaded around the start.' };
  const now = Date.now();
  // Nodes and arcs.
  const nodeIdx = new Map(), nodeLat = [], nodeLon = [];
  const node = (k) => { let i = nodeIdx.get(k); if (i == null) { i = nodeLat.length; nodeIdx.set(k, i); const [a, b] = k.split(',').map(Number); nodeLat.push(a); nodeLon.push(b); } return i; };
  const arcFrom = [], arcTo = [], arcSeg = [], arcFwd = [], arcCost = [];
  segs.forEach((s, si) => {
    const a = node(s.a), b = node(s.b);
    const c = mode === 'km' ? s.len / 1000 : s.len / (SPEED[s.cls] / 3.6) / 60; // km or minutes
    if (s.ow >= 0) { arcFrom.push(a); arcTo.push(b); arcSeg.push(si); arcFwd.push(1); arcCost.push(c); }
    if (s.ow <= 0) { arcFrom.push(b); arcTo.push(a); arcSeg.push(si); arcFwd.push(0); arcCost.push(c); }
  });
  const N = nodeLat.length, A = arcFrom.length;
  const csr = (by) => { const head = new Int32Array(N + 1); for (let i = 0; i < A; i++) head[by[i] + 1]++; for (let i = 0; i < N; i++) head[i + 1] += head[i]; const list = new Int32Array(A), fill = head.slice(0, N); for (let i = 0; i < A; i++) list[fill[by[i]]++] = i; return { head, list }; };
  const out = csr(arcFrom), inn = csr(arcTo);
  // Start: the nearest junction or street end.
  let s0 = -1, sd = 500;
  for (let i = 0; i < N; i++) { const d = metres(start[0], start[1], nodeLat[i], nodeLon[i]); if (d < sd) { sd = d; s0 = i; } }
  if (s0 < 0) return { error: 'No street within 500 m of the start.' };
  // Worth of each segment.
  const worth = new Float64Array(segs.length), kindOf = new Uint8Array(segs.length); // 1 new, 2 stale
  segs.forEach((s, i) => {
    if (!highways && TRANSIT_ONLY.has(s.cls)) return;
    if (!s.last) { worth[i] = 1; kindOf[i] = 1; return; }
    const days = (now - s.last) / DAY;
    if (days < freshDays) return;
    worth[i] = 0.35 + 0.55 * Math.min(1, (days - freshDays) / 365); kindOf[i] = 2;
  });
  // g: arcs by the node they are searched from; to: the arc's other end.
  const dijkstra = (src, g, to, limit, stopEarly) => {
    const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
    const h = new Heap(); dist[src] = 0; h.push(0, src);
    let firstTarget = Infinity;
    while (h.size) {
      const u = h.pop(), du = dist[u];
      if (du > limit) break;
      if (stopEarly) {
        if (firstTarget === Infinity) { for (let k = g.head[u]; k < g.head[u + 1]; k++) if (worth[arcSeg[g.list[k]]] > 0) { firstTarget = du; break; } }
        else if (du > Math.max(firstTarget * 4, firstTarget + (mode === 'km' ? 5 : 8))) break;
      }
      for (let k = g.head[u]; k < g.head[u + 1]; k++) {
        const a = g.list[k], v = to[a];
        const nd = du + arcCost[a];
        if (nd < dist[v]) { dist[v] = nd; prev[v] = a; h.push(nd, v); }
      }
    }
    return { dist, prev };
  };
  // Cost from every node back to the start (over arcs in reverse).
  const back = dijkstra(s0, inn, arcFrom, Infinity, false);
  const route = []; // arcs in order
  let cur = s0, used = 0;
  const targets = [];
  for (let a = 0; a < A; a++) if (worth[arcSeg[a]] > 0) targets.push(a);
  for (let iter = 0; iter < 3000; iter++) {
    const left = budget - used;
    if (left <= 0) break;
    const { dist, prev } = dijkstra(cur, out, arcTo, left, true);
    let best = -1, bestV = 0;
    for (const a of targets) {
      const si = arcSeg[a];
      if (worth[si] <= 0) continue;
      const du = dist[arcFrom[a]];
      if (du === Infinity) continue;
      const cost = du + arcCost[a];
      if (used + cost + (loop ? back.dist[arcTo[a]] : 0) > budget) continue;
      const v = (worth[si] * segs[si].len) / (cost + (mode === 'km' ? 0.05 : 0.1));
      if (v > bestV) { bestV = v; best = a; }
    }
    if (best < 0) break;
    const path = [];
    for (let x = arcFrom[best]; x !== cur; x = arcFrom[prev[x]]) path.push(prev[x]);
    path.reverse(); path.push(best);
    for (const a of path) { route.push(a); used += arcCost[a]; }
    for (const a of path) worth[arcSeg[a]] = 0;
    cur = arcTo[best];
  }
  if (loop && cur !== s0 && back.dist[cur] < Infinity) {
    for (let x = cur; x !== s0; x = arcTo[back.prev[x]]) { const a = back.prev[x]; route.push(a); used += arcCost[a]; }
  }
  // The line, and what it covers.
  const line = [];
  const seen = new Set();
  let newKm = 0, staleKm = 0, totalKm = 0, minutes = 0;
  const legs = [];
  for (const a of route) {
    const s = segs[arcSeg[a]];
    const idx = [];
    for (let j = 0; j < s.n; j++) idx.push(s.start + j);
    if (!arcFwd[a]) idx.reverse();
    for (const p of idx) { const la = pts[p * 2], lo = pts[p * 2 + 1]; const L = line.length; if (!L || line[L - 2] !== la || line[L - 1] !== lo) line.push(la, lo); }
    totalKm += s.len / 1000; minutes += s.len / (SPEED[s.cls] / 3.6) / 60;
    const first = !seen.has(arcSeg[a]); seen.add(arcSeg[a]);
    const k = first ? kindOf[arcSeg[a]] : 0;
    if (k === 1) newKm += s.len / 1000; else if (k === 2) staleKm += s.len / 1000;
    const name = s.name || CLASSES[s.cls].replace('_', ' ');
    const prevLeg = legs[legs.length - 1];
    if (prevLeg && prevLeg.name === name) { prevLeg.km += s.len / 1000; if (k) prevLeg.kind = Math.max(prevLeg.kind, k); }
    else legs.push({ name, km: s.len / 1000, kind: k, days: s.last ? Math.floor((now - s.last) / DAY) : -1 });
  }
  const steps = route.length ? directions(route, arcSeg, arcFwd, segs, pts).steps : [];
  return { line, steps, totalKm, minutes, newKm, staleKm, legs, missing: area.missing, start: [nodeLat[s0], nodeLon[s0]], loop };
}

// ---------- directions ----------

const RAD = Math.PI / 180;
function bearing(la1, lo1, la2, lo2) {
  const y = Math.sin((lo2 - lo1) * RAD) * Math.cos(la2 * RAD);
  const x = Math.cos(la1 * RAD) * Math.sin(la2 * RAD) - Math.sin(la1 * RAD) * Math.cos(la2 * RAD) * Math.cos((lo2 - lo1) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const isLink = (c) => c >= 8 && c <= 12;
const isFast = (c) => c === 0 || c === 1;
const roadName = (s) => s.name || '';

/** The line and turn-by-turn steps of a route: `arcs` in driving order, each a segment walked forwards
 *  or backwards. A new step starts where the street name changes or the road bends by more than 50
 *  degrees at a junction; short unnamed bits (a slip lane, a junction's middle) join the step before.
 *  `vias`: arc indexes where a stop is reached (a multi-stop route). Steps:
 *  { type: depart|turn|via|arrive, mod, name, text, lat, lon, i (point index in the line), at (m along) }. */
function directions(arcs, arcSeg, arcFwd, segs, pts, vias = new Set(), from = null, to = null) {
  const line = [], cum = [];
  let along = 0;
  const push = (la, lo) => {
    const L = line.length;
    if (L && line[L - 2] === la && line[L - 1] === lo) return;
    if (L) along += metres(line[L - 2], line[L - 1], la, lo);
    line.push(la, lo); cum.push(along);
  };
  if (from) push(from[0], from[1]);
  const steps = [];
  let runName = null, runCls = -1, minutes = 0;
  // Bearing into and out of point index p of the line, over about 20 m.
  const bIn = (p) => { let q = p - 1; while (q > 0 && cum[p] - cum[q] < 20) q--; return q < 0 ? null : bearing(line[2 * q], line[2 * q + 1], line[2 * p], line[2 * p + 1]); };
  const pending = []; // [point index, segment] at each arc start: the bearings need the points after it
  for (let k = 0; k < arcs.length; k++) {
    const a = arcs[k], s = segs[arcSeg[a]];
    const startP = Math.max(0, line.length / 2 - 1);
    const idx = []; for (let j = 0; j < s.n; j++) idx.push(s.start + j);
    if (!arcFwd[a]) idx.reverse();
    for (const p of idx) push(pts[p * 2], pts[p * 2 + 1]);
    minutes += s.len / (SPEED[s.cls] / 3.6) / 60;
    pending.push({ p: line.length ? startP : 0, s, via: vias.has(k) });
  }
  if (to) push(to[0], to[1]);
  const lastP = line.length / 2 - 1;
  const bOut = (p) => { let q = p + 1; while (q < lastP && cum[q] - cum[p] < 20) q++; return q > lastP ? null : bearing(line[2 * p], line[2 * p + 1], line[2 * q], line[2 * q + 1]); };
  for (let k = 0; k < pending.length; k++) {
    const { p, s, via } = pending[k];
    const name = roadName(s);
    if (k === 0) {
      const b = bOut(p);
      steps.push({ type: 'depart', mod: 'straight', name, text: `Head ${b == null ? '' : COMPASS[Math.round(b / 45) % 8] + ' '}${name ? `on ${name}` : ''}`.trim(), lat: line[2 * p], lon: line[2 * p + 1], i: p, at: cum[p] });
      runName = name; runCls = s.cls;
      continue;
    }
    if (via) steps.push({ type: 'via', mod: 'via', name: '', text: 'Reach the next stop', lat: line[2 * p], lon: line[2 * p + 1], i: p, at: cum[p] });
    const b1 = bIn(p), b2 = bOut(p);
    let turn = b1 == null || b2 == null ? 0 : ((b2 - b1 + 540) % 360) - 180; // + right, - left
    const sharp = Math.abs(turn);
    const short = s.len < 30 && !name;
    const sameRoad = name === runName || (!name && !runName);
    if ((sameRoad || short) && sharp < 50 && !(isLink(s.cls) && !isLink(runCls))) { if (name) runName = name; runCls = s.cls; continue; }
    if (sameRoad && sharp < 50) { runCls = s.cls; continue; }
    const side = turn > 0 ? 'right' : 'left';
    let mod, verb;
    if (isLink(s.cls) && !isLink(runCls)) {
      const what = isFast(runCls) ? 'exit' : 'ramp';
      mod = sharp < 20 ? 'ramp' : `ramp-${side}`; verb = sharp < 20 ? `Take the ${what}` : `Take the ${what} on the ${side}`;
      // Where the ramp leads: the next road after it that has a name.
      let lead = name;
      for (let j = k + 1; !lead && j < pending.length && isLink(pending[j].s.cls); j++) lead = roadName(pending[j].s);
      if (!lead) for (let j = k + 1; j < pending.length; j++) if (!isLink(pending[j].s.cls)) { lead = roadName(pending[j].s); break; }
      steps.push({ type: 'turn', mod, name: lead, text: verb + (lead ? ` toward ${lead}` : ''), lat: line[2 * p], lon: line[2 * p + 1], i: p, at: cum[p] });
      runName = name; runCls = s.cls; continue;
    }
    else if (isLink(runCls) && isFast(s.cls)) { mod = 'merge'; verb = 'Merge'; }
    else if (sharp < 25) { mod = 'straight'; verb = 'Continue'; }
    else if (sharp < 55) { mod = `slight-${side}`; verb = `Bear ${side}`; }
    else if (sharp < 135) { mod = side; verb = `Turn ${side}`; }
    else if (sharp < 170) { mod = `sharp-${side}`; verb = `Sharp ${side}`; }
    else { mod = 'uturn'; verb = 'Make a U-turn'; }
    const onto = name ? (mod === 'merge' ? ` onto ${name}` : mod.startsWith('ramp') ? ` to ${name}` : ` onto ${name}`) : '';
    steps.push({ type: 'turn', mod, name, text: verb + onto, lat: line[2 * p], lon: line[2 * p + 1], i: p, at: cum[p] });
    runName = name; runCls = s.cls;
  }
  // Two turns within 30 m (across a divided road's median, a short connector) read as one: the turn
  // from the road before the first to the road after the second, onto the second's road.
  for (let k = steps.length - 1; k > 1; k--) {
    const a = steps[k - 1], b = steps[k];
    if (a.type !== 'turn' || b.type !== 'turn' || b.at - a.at > 30) continue;
    if (a.mod.startsWith('ramp') || b.mod.startsWith('ramp') || a.mod === 'merge' || b.mod === 'merge') continue;
    const b1 = bIn(a.i), b2 = bOut(b.i);
    const turn = b1 == null || b2 == null ? 0 : ((b2 - b1 + 540) % 360) - 180, sharp = Math.abs(turn), side = turn > 0 ? 'right' : 'left';
    const [mod, verb] = sharp < 25 ? ['straight', 'Continue'] : sharp < 55 ? [`slight-${side}`, `Bear ${side}`] : sharp < 135 ? [side, `Turn ${side}`] : sharp < 170 ? [`sharp-${side}`, `Sharp ${side}`] : ['uturn', 'Make a U-turn'];
    const prevName = steps[k - 2]?.name;
    steps.splice(k - 1, 2, mod === 'straight' && b.name === prevName ? null : { ...a, mod, name: b.name, text: verb + (b.name ? ` onto ${b.name}` : '') });
  }
  for (let k = steps.length - 1; k >= 0; k--) if (!steps[k]) steps.splice(k, 1);
  steps.push({ type: 'arrive', mod: 'arrive', name: '', text: 'Arrive', lat: line[2 * lastP], lon: line[2 * lastP + 1], i: lastP, at: cum[lastP] ?? 0 });
  return { line, steps, km: along / 1000, minutes };
}

// ---------- point to point ----------

/** The street graph of a set of segments: arcs (one-way streets kept), costed in seconds. */
function graphOf(segs) {
  const nodeIdx = new Map(), nodeLat = [], nodeLon = [];
  const node = (k) => { let i = nodeIdx.get(k); if (i == null) { i = nodeLat.length; nodeIdx.set(k, i); const [a, b] = k.split(',').map(Number); nodeLat.push(a); nodeLon.push(b); } return i; };
  const arcFrom = [], arcTo = [], arcSeg = [], arcFwd = [], arcCost = [];
  segs.forEach((s, si) => {
    const a = node(s.a), b = node(s.b), c = s.len / (SPEED[s.cls] / 3.6);
    if (s.ow >= 0) { arcFrom.push(a); arcTo.push(b); arcSeg.push(si); arcFwd.push(1); arcCost.push(c); }
    if (s.ow <= 0) { arcFrom.push(b); arcTo.push(a); arcSeg.push(si); arcFwd.push(0); arcCost.push(c); }
  });
  const N = nodeLat.length, A = arcFrom.length;
  const head = new Int32Array(N + 1); for (let i = 0; i < A; i++) head[arcFrom[i] + 1]++; for (let i = 0; i < N; i++) head[i + 1] += head[i];
  const list = new Int32Array(A), fill = head.slice(0, N); for (let i = 0; i < A; i++) list[fill[arcFrom[i]]++] = i;
  // Which nodes are on a street a car can start or stop on (not a motorway or its ramps).
  const local = new Uint8Array(N);
  for (let i = 0; i < A; i++) if (!TRANSIT_ONLY.has(segs[arcSeg[i]].cls) && !isLink(segs[arcSeg[i]].cls)) { local[arcFrom[i]] = 1; local[arcTo[i]] = 1; }
  return { N, nodeLat, nodeLon, arcFrom, arcTo, arcSeg, arcFwd, arcCost, head, list, local };
}
function nearestNode(g, p, maxM = 400) {
  let best = -1, bd = maxM, any = -1, ad = maxM;
  const dLat = maxM / 110540, dLon = maxM / (111320 * Math.cos(p[0] * RAD));
  for (let i = 0; i < g.N; i++) {
    if (Math.abs(g.nodeLat[i] - p[0]) > dLat || Math.abs(g.nodeLon[i] - p[1]) > dLon) continue;
    const d = metres(p[0], p[1], g.nodeLat[i], g.nodeLon[i]);
    if (d < ad) { ad = d; any = i; }
    if (g.local[i] && d < bd) { bd = d; best = i; }
  }
  return best >= 0 ? best : any;
}
function astar(g, s0, t0) {
  const vmax = 130 / 3.6; // heuristic: straight line at motorway speed (never overestimates)
  const hOf = (i) => metres(g.nodeLat[i], g.nodeLon[i], g.nodeLat[t0], g.nodeLon[t0]) / vmax;
  const dist = new Float64Array(g.N).fill(Infinity), prev = new Int32Array(g.N).fill(-1), done = new Uint8Array(g.N);
  const h = new Heap(); dist[s0] = 0; h.push(hOf(s0), s0);
  while (h.size) {
    const u = h.pop();
    if (done[u]) continue; done[u] = 1;
    if (u === t0) break;
    for (let k = g.head[u]; k < g.head[u + 1]; k++) {
      const a = g.list[k], v = g.arcTo[a], nd = dist[u] + g.arcCost[a];
      if (nd < dist[v]) { dist[v] = nd; prev[v] = a; h.push(nd + hOf(v), v); }
    }
  }
  if (dist[t0] === Infinity) return null;
  const arcs = []; for (let x = t0; x !== s0; x = g.arcFrom[prev[x]]) arcs.push(prev[x]);
  return { arcs: arcs.reverse(), seconds: dist[t0] };
}

/** Fastest drive through stops in order (two or more), over every street near each stop and the
 *  through roads between them (keys and majorKeys, from common.js routeTiles). With tiles missing it
 *  routes on what is there and says which were missing. */
function routeVia({ dir, majorDir, points, keys, majorKeys }) {
  const area = buildSegments(dir, keys, majorKeys, majorDir);
  const { segs, pts } = area;
  if (!segs.length) return { missing: area.missing, error: 'No streets loaded on the way.' };
  const g = graphOf(segs);
  const snapped = points.map((p) => nearestNode(g, p));
  const bad = snapped.findIndex((x) => x < 0);
  if (bad >= 0) return { missing: area.missing, error: bad === 0 ? 'No street near the start.' : bad === points.length - 1 ? 'No street near the end.' : `No street near stop ${bad + 1}.`, noStreet: bad };
  const arcs = [], vias = new Set();
  let seconds = 0;
  for (let i = 0; i + 1 < snapped.length; i++) {
    if (snapped[i] === snapped[i + 1]) { if (i > 0) vias.add(arcs.length); continue; }
    const r = astar(g, snapped[i], snapped[i + 1]);
    if (!r) return { missing: area.missing, error: points.length > 2 ? `No way through to stop ${i + 2} on the loaded streets.` : 'No way through on the loaded streets.', noWay: true };
    if (i > 0) vias.add(arcs.length);
    arcs.push(...r.arcs); seconds += r.seconds;
  }
  const d = directions(arcs, g.arcSeg, g.arcFwd, segs, pts, vias, points[0], points[points.length - 1]);
  return { line: d.line, steps: d.steps, km: d.km, minutes: seconds / 60, missing: area.missing, stops: snapped.map((i) => [g.nodeLat[i], g.nodeLon[i]]) };
}

const MAX_ROUTE_TILES = 49;
/** Avicide's drive to the next camera, the old way (kept for callers that pass two points only). */
function route({ dir, from, to }) {
  const pad = 0.015;
  const keys = tilesIn(Math.min(from[0], to[0]) - pad, Math.min(from[1], to[1]) - pad, Math.max(from[0], to[0]) + pad, Math.max(from[1], to[1]) + pad);
  if (keys.length > MAX_ROUTE_TILES) return { far: true };
  return routeVia({ dir, points: [from, to], keys, majorKeys: [] });
}

// ---------- messages ----------

parentPort.on('message', (m) => {
  let result;
  try {
    if (m.cmd === 'trails') { trails = m.trails; trailsVersion = m.version; viewCache = null; result = true; }
    else if (m.cmd === 'invalidate') {
      if (!m.keys) tiles.clear();
      else { const want = new Set(m.keys); for (const ck of [...tiles.keys()]) if (want.has(ck.slice(ck.lastIndexOf('/') + 1))) tiles.delete(ck); }
      viewCache = null; result = true;
    }
    else if (m.cmd === 'coverage') result = coverage(m);
    else if (m.cmd === 'plan') result = plan(m);
    else if (m.cmd === 'route') result = route(m);
    else if (m.cmd === 'via') result = routeVia(m);
    else throw new Error(`unknown ${m.cmd}`);
    parentPort.postMessage({ id: m.id, result });
  } catch (e) {
    parentPort.postMessage({ id: m.id, error: String(e?.message ?? e) });
  }
});
