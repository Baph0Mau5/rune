// The cell tower layer (cells/towers.ts) for any Leaflet map: a tower mark at each one (white: OpenCelliD's
// position, orange: estimated, grey: a rough estimate), and a dashed circle for how far off it may be. Each map has its own switch, kept between runs: a "Towers" button in
// the map's corner, or (control: false) the map's own row of layer switches (useTowersShown).
import L from 'leaflet';
import { getTowers, setTowersShown, subscribeTowers, subscribeTowersShown, Tower, towersShown, towerTitle } from '../cells/towers';
import { textTip } from '../maptext';

export const TOWER_COLOR = '#ff8a1f';
const Q_COLOR = { known: '#ffffff', good: TOWER_COLOR, fair: '#ffb86b', rough: '#9a8a7a' } as const;
const HOW = {
  known: 'position from OpenCelliD',
  fit: 'estimated from how its signal falls off',
  centre: 'estimated: the centre of where it was heard, so it sits near the roads',
} as const;

let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.rune-tower{background:none;border:none}
.rune-towers-btn{font:600 11px ui-monospace,monospace;letter-spacing:.6px;padding:4px 8px;cursor:pointer;color:#e8e8e8;
background:rgba(10,10,13,.94);border:1px solid rgba(255,255,255,.2)}
.rune-towers-btn.on{border-color:${TOWER_COLOR};color:${TOWER_COLOR}}`;
  document.head.appendChild(s);
}

const icon = (t: Tower) => L.divIcon({
  className: 'rune-tower', iconSize: [18, 20], iconAnchor: [9, 18],
  // A mast: a triangle on a stem, outlined so it reads on any map.
  html: `<svg width="18" height="20" viewBox="0 0 18 20"><path d="M9 1 L16 15 L2 15 Z" fill="${Q_COLOR[t.quality]}" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/>`
    + `<path d="M9 15 V19" stroke="#000" stroke-width="3"/><path d="M9 15 V19" stroke="${Q_COLOR[t.quality]}" stroke-width="1.5"/></svg>`,
});

const ago = (t: number) => (t ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '');
const tipText = (t: Tower) =>
  `Cell tower (${HOW[t.method]}${t.method === 'known' ? '' : `, ${t.quality}`}): ${towerTitle(t)}${t.detail ? ` · ${t.detail}` : ''} · ${t.spots ? `from ${t.spots} spot${t.spots === 1 ? '' : 's'}` : 'heard without a position'}`
  + `${t.spots > 1 ? ` over ${t.spreadM >= 1000 ? `${(t.spreadM / 1000).toFixed(1)} km` : `${t.spreadM} m`}` : ''} · within about ${t.radiusM >= 1000 ? `${(t.radiusM / 1000).toFixed(1)} km` : `${t.radiusM} m`}`
  + `${t.best > -900 ? ` · strongest ${t.best}` : ''}${t.last ? ` · last ${ago(t.last)}` : ''}`;

/** Adds the tower layer to a map; returns the cleanup. mapId names its switch ("drive", "sigint", ...). */
export function addTowerLayer(map: L.Map, mapId: string, opts: { control?: boolean } = {}): () => void {
  addStyle();
  if (!map.getPane('towers')) { const p = map.createPane('towers'); p.style.zIndex = '610'; }
  if (!map.getPane('towerAreas')) { const p = map.createPane('towerAreas'); p.style.zIndex = '455'; p.style.pointerEvents = 'none'; }
  const group = L.layerGroup();
  const marks = new Map<string, { m: L.Marker; c: L.Circle; v: string }>();
  let btn: HTMLElement | null = null;

  const draw = () => {
    const want = new Set<string>();
    for (const t of getTowers().towers) {
      want.add(t.key);
      const v = `${t.lat.toFixed(6)}|${t.lon.toFixed(6)}|${t.radiusM}|${t.quality}|${t.spots}|${t.last}`;
      const ex = marks.get(t.key);
      if (ex && ex.v === v) continue;
      if (ex) { ex.m.remove(); ex.c.remove(); }
      const c = L.circle([t.lat, t.lon], { radius: t.radiusM, pane: 'towerAreas', color: Q_COLOR[t.quality], weight: 1, opacity: 0.5, dashArray: '4 4', fill: false, interactive: false }).addTo(group);
      const m = L.marker([t.lat, t.lon], { icon: icon(t), pane: 'towers', keyboard: false }).bindTooltip(textTip(tipText(t))).addTo(group);
      marks.set(t.key, { m, c, v });
    }
    for (const [k, x] of marks) if (!want.has(k)) { x.m.remove(); x.c.remove(); marks.delete(k); }
    if (btn) {
      const h = getTowers().hidden;
      btn.textContent = `▲ TOWERS ${marks.size}${h ? ` · ${h} WAITING` : ''}`;
      btn.title = `Show or hide the cell towers.${h ? ` ${h} cells are not placed yet: heard from too few places, or only near where you stay (home, work), where Rune never puts one. Driving past them from more sides places them.` : ''}`;
    }
  };
  const show = () => {
    const on = towersShown(mapId);
    if (on && !map.hasLayer(group)) group.addTo(map);
    if (!on && map.hasLayer(group)) group.remove();
    btn?.classList.toggle('on', on);
  };

  let ctl: L.Control | null = null;
  if (opts.control !== false) {
    const C = L.Control.extend({
      onAdd() {
        const b = L.DomUtil.create('button', 'rune-towers-btn');
        b.setAttribute('type', 'button');
        L.DomEvent.disableClickPropagation(b);
        b.onclick = () => setTowersShown(mapId, !towersShown(mapId));
        btn = b;
        return b;
      },
    });
    ctl = new C({ position: 'topright' }).addTo(map);
  }
  const offT = subscribeTowers(draw);
  const offS = subscribeTowersShown(show);
  show();
  return () => { offT(); offS(); ctl?.remove(); group.remove(); marks.clear(); };
}
