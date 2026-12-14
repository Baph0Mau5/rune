// Biscuit fleet (War Rig > Biscuit): which Biscuit is the Node Manager, and the nodes assigned to it.
//
// Stock Biscuit firmware runs one board as a Manager that gathers nodes over ESP-NOW (Biscuit wiki,
// features/node-management). The wiki documents none of the commands. Those below, their arguments and
// the order they go in are what Biscuit Manager 1.1.0 (Android) sends: BiscuitCommands and BiscuitViewModel.
// The roster comes back as a snapshot (biscuit/snapshot.ts). Every reply still shows in the tab.
//
// Role: Off, Manager or Node (CMD:setnoderole:), with the Node Manager switched on for Manager only
// (CMD:setnodesenabled:). A board switched to Node joins a fleet after a restart (CMD:reboot:), and drops
// its own Bluetooth once a Manager claims it, so its link to Rune going quiet is expected: from then on it
// reports through the Manager.
import { getLink, sendTo, subscribeLink, tapBiscuit } from '../boards/link';
import type { BoardLive, ClusterNode, LinkState } from '../boards/types';

/** Every command Rune sends a Manager, in one place. MAC: the node's MAC as the Manager lists it. */
export const CMD = {
  snapshot: 'CMD:getnodesnapshot:',
  role: (r: 'off' | 'manager' | 'node') => `CMD:setnoderole:${r}`,
  managerOn: 'CMD:setnodesenabled:1',
  managerOff: 'CMD:setnodesenabled:0',
  fleetMode: (m: 'secure' | 'extended') => `CMD:setnodemode:${m}`,
  reboot: 'CMD:reboot:',
  discover: 'CMD:nodeaccept:',
  stopDiscover: 'CMD:nodestopaccept:',
  add: (mac: string) => `CMD:nodeadd:${mac}`,
  addAll: 'CMD:nodeaddall:',
  remove: (mac: string) => `CMD:noderemove:${mac}`,
  removeAll: 'CMD:noderemoveall:',
  identify: (mac: string) => `CMD:nodeidentify:${mac}`,
  wardrive: 'CMD:nodewardrivestart:',
  stopWardrive: 'CMD:stopnodewardrive:',
} as const;

/** The wiki's discovery window: the Manager accepts new nodes for 30 s. */
export const DISCOVER_MS = 30000;

/** A node the user put under the Manager. board: the Biscuit's Rune address when Rune knows it as a
 * board; node: the MAC the Manager lists it by, once matched. state: waiting = not found by discovery
 * yet, adding = nodeadd sent, saved = the Manager lists it as saved. */
export type Assigned = { key: string; board?: string; node?: string; name: string; at: number; state: 'waiting' | 'adding' | 'saved'; sentAt?: number };
/** One line Rune sent or the Manager answered. */
export type FleetLine = { at: number; dir: 'out' | 'in'; line: string; bad?: boolean };
/** bulkUntil: an Add all is running on the Manager (discovery stays open until it reports, or this time).
 * missed: nodes found in the last discovery window that were not added before it closed (the Manager forgets them). */
export type FleetState = { manager: string | null; managerName?: string; assigned: Record<string, Assigned>; discoverUntil: number; lines: FleetLine[]; bulkUntil: number; missed: number };

const KEY = 'rune.biscuitFleet';
type Saved = { manager: string | null; managerName?: string; assigned: Record<string, Assigned> };
const load = (): Saved => {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (j && typeof j === 'object') return { manager: typeof j.manager === 'string' ? j.manager : null, managerName: j.managerName, assigned: j.assigned && typeof j.assigned === 'object' ? j.assigned : {} };
  } catch { /* first run, or not a browser */ }
  return { manager: null, assigned: {} };
};
const saved = load();
let state: FleetState = { ...saved, discoverUntil: 0, lines: [], bulkUntil: 0, missed: 0 };
const listeners = new Set<(s: FleetState) => void>();
function set(p: Partial<FleetState>) {
  state = { ...state, ...p };
  if ('manager' in p || 'assigned' in p || 'managerName' in p) {
    try { localStorage.setItem(KEY, JSON.stringify({ manager: state.manager, managerName: state.managerName, assigned: state.assigned })); } catch { /* storage full or absent */ }
  }
  listeners.forEach((l) => l(state));
}
export const getFleet = () => state;
export function subscribeFleet(cb: (s: FleetState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

const addLine = (l: FleetLine) => set({ lines: [...state.lines.slice(-39), l] });
/** Send one command to a board and keep it in the tab's log. */
function toBoard(address: string, line: string) {
  addLine({ at: Date.now(), dir: 'out', line });
  return sendTo(address, line);
}
/** Send one command to the Manager and keep it in the tab's log. */
function toManager(line: string) {
  return state.manager ? toBoard(state.manager, line) : Promise.resolve();
}

// ---- which boards are Biscuits, and which can manage ----

/** Single-chip Biscuits (Crumb, DIY, AWOK, Nyan) and dedicated Biscuit Nodes can only be nodes (wiki). */
export function canManage(b: Pick<BoardLive, 'bmodel'>): boolean {
  const m = (b.bmodel ?? '').toLowerCase();
  return !/crumb|diy|awok|nyan|\bnode\b/.test(m);
}

/** Same chip: a board's Bluetooth address and the MAC a Manager lists it by differ in the last byte
 * (an ESP32's BLE address is its Wi-Fi MAC + 2), so match the first five bytes and allow 3 apart. */
export function sameChip(a: string, b: string): boolean {
  const x = a.toUpperCase(), y = b.toUpperCase();
  if (x.length !== 17 || y.length !== 17) return x === y;
  return x.slice(0, 14) === y.slice(0, 14) && Math.abs(parseInt(x.slice(15), 16) - parseInt(y.slice(15), 16)) <= 3;
}

/** The Manager's node records (the ones its latest full list still holds). */
export function managerNodes(s: LinkState = getLink()): ClusterNode[] {
  const m = state.manager ? s.boards[state.manager] : undefined;
  return Object.values(m?.cnodes ?? {}).filter((n) => n.listed !== false);
}
/** The Manager's node record for a Biscuit board Rune knows, if it lists it. */
export const nodeForBoard = (address: string, s: LinkState = getLink()) => managerNodes(s).find((n) => sameChip(n.id, address));

// ---- actions ----

/** Make this Biscuit the Manager (or none). The old Manager is set back to Off, as the app's role picker does. */
export function setManager(address: string | null) {
  const old = state.manager;
  if (old && old !== address && getLink().boards[old]?.status === 'connected') { toBoard(old, CMD.role('off')); toBoard(old, CMD.managerOff); }
  const b = address ? getLink().boards[address] : undefined;
  // Nodes saved on the old Manager are its own: they stay assigned to it only in its memory.
  set({ manager: address, managerName: b?.name, assigned: address === old ? state.assigned : {}, discoverUntil: 0 });
  if (address) turnManagerOn();
}
/** Role Manager with its Node Manager on, then read the roster. */
export const turnManagerOn = () => { toManager(CMD.role('manager')); toManager(CMD.managerOn); toManager(CMD.snapshot); };
export const setFleetMode = (m: 'secure' | 'extended') => { toManager(CMD.fleetMode(m)); toManager(CMD.snapshot); };
export const refresh = () => { toManager(CMD.snapshot); };
/** Switch a Biscuit (not the Manager) to Node. It joins a fleet after a restart. */
export const makeNode = (address: string) => { toBoard(address, CMD.role('node')); toBoard(address, CMD.snapshot); };
/** Switch a Biscuit back to Off (no fleet). */
export const makeOff = (address: string) => { toBoard(address, CMD.role('off')); toBoard(address, CMD.managerOff); toBoard(address, CMD.snapshot); };
/** Restart a Biscuit, so a role change takes effect. Its link drops and Rune reconnects it. */
export const restartBoard = (address: string) => { toBoard(address, CMD.reboot); };

let stopTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
/** Open the Manager's 30 s discovery window (or start it over, to keep it open); Rune reads its list every 3 s.
 * The Manager forgets a found node when the window closes unless it was added, as Biscuit's app says. */
export function discover() {
  if (!state.manager) return;
  toManager(CMD.discover);
  set({ discoverUntil: Date.now() + DISCOVER_MS, missed: 0 });
  if (stopTimer) clearTimeout(stopTimer);
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (state.manager) sendTo(state.manager, CMD.snapshot); }, 3000);
  stopTimer = setTimeout(autoStop, DISCOVER_MS);
}
/** The window's own end: wait while an Add all is still running, so the Manager is not closed mid-add. */
function autoStop() {
  if (state.bulkUntil > Date.now()) { set({ discoverUntil: state.bulkUntil }); stopTimer = setTimeout(autoStop, Math.max(1000, state.bulkUntil - Date.now())); return; }
  stopDiscovery();
}
export function stopDiscovery() {
  // Found but not added: these drop off the Manager now.
  if (state.discoverUntil) set({ missed: managerNodes().filter((n) => n.pending).length });
  if (stopTimer) clearTimeout(stopTimer);
  if (pollTimer) clearInterval(pollTimer);
  stopTimer = pollTimer = null;
  if (state.discoverUntil) { toManager(CMD.stopDiscover); toManager(CMD.snapshot); }
  set({ discoverUntil: 0 });
}

export const addNode = (mac: string) => { toManager(CMD.add(mac)); };
// Add all / Remove all run in the background on the Manager: it answers ACCEPTED,<op>,<count> (or BUSY),
// then DATA:NODEBULK with the result, and Rune reads the roster again then.
export const addAll = () => { set({ bulkUntil: Date.now() + 20000 }); toManager(CMD.addAll); };
export const identify = (mac: string) => { toManager(CMD.identify(mac)); };
export function removeNode(mac: string) {
  toManager(CMD.remove(mac));
  const rest = Object.fromEntries(Object.entries(state.assigned).filter(([, a]) => !(a.node && sameChip(a.node, mac))));
  set({ assigned: rest });
}
export function removeAll() { toManager(CMD.removeAll); set({ assigned: {} }); }
export const startWardrive = () => { toManager(CMD.wardrive); };
export const stopWardrive = () => { toManager(CMD.stopWardrive); };

/** Put a Biscuit Rune knows under the Manager: open discovery, and add it once the Manager finds it. */
export function assignBoard(b: Pick<BoardLive, 'address' | 'name'>) {
  if (!state.manager || b.address === state.manager) return;
  const n = nodeForBoard(b.address);
  const a: Assigned = { key: b.address, board: b.address, node: n?.id, name: b.name, at: Date.now(), state: n && !n.pending ? 'saved' : 'waiting' };
  set({ assigned: { ...state.assigned, [a.key]: a } });
  if (a.state !== 'saved' && !state.discoverUntil) discover();
  match();
}
/** Put a node the Manager found (a dedicated Biscuit Node, or any node Rune has no link to) under it. */
export function assignNode(n: ClusterNode) {
  if (!state.manager) return;
  const a: Assigned = { key: n.id, node: n.id, name: n.name || n.id, at: Date.now(), state: n.pending === false ? 'saved' : 'adding', sentAt: Date.now() };
  set({ assigned: { ...state.assigned, [a.key]: a } });
  if (a.state === 'adding') addNode(n.id);
}
/** Take a node back off the Manager (its saved record too, if it has one). */
export function unassign(key: string) {
  const a = state.assigned[key];
  if (!a) return;
  const { [key]: _gone, ...rest } = state.assigned;
  set({ assigned: rest });
  if (a.node && a.state !== 'waiting') toManager(CMD.remove(a.node));
}

// ---- keeping assignments in step with what the Manager lists ----

/** Match waiting boards to the nodes the Manager found, send nodeadd for them, and mark saved ones. */
function match() {
  if (!state.manager) return;
  const nodes = managerNodes();
  const now = Date.now();
  let changed = false;
  const next = { ...state.assigned };
  for (const a of Object.values(next)) {
    const n = a.node ? nodes.find((x) => sameChip(x.id, a.node!)) : a.board ? nodes.find((x) => sameChip(x.id, a.board!)) : undefined;
    if (!n) continue;
    if (n.pending === false && a.state !== 'saved') { next[a.key] = { ...a, node: n.id, state: 'saved' }; changed = true; }
    else if (n.pending !== false && (a.state === 'waiting' || (a.state === 'adding' && now - (a.sentAt ?? 0) > 10000))) {
      next[a.key] = { ...a, node: n.id, state: 'adding', sentAt: now }; changed = true;
      addNode(n.id);
    }
  }
  if (changed) set({ assigned: next });
}

let lastNodes = '';
let started = false;
/** Start following the Manager's replies. Safe to call more than once. */
export function startFleet() {
  if (started) return;
  started = true;
  subscribeLink((s) => {
    const m = state.manager ? s.boards[state.manager] : undefined;
    const key = JSON.stringify(m?.cnodes ?? null);
    if (key !== lastNodes) { lastNodes = key; match(); }
    if (m && m.name !== state.managerName && m.name) set({ managerName: m.name });
  });
  tapBiscuit((address, line) => {
    const fleetBoard = address === state.manager || Object.values(state.assigned).some((x) => x.board === address);
    const ours = /^RSP:(setnoderole|reboot):/.test(line);
    if (!fleetBoard && !ours) return;
    const reply = /^RSP:(get|set|stop)?node/i.test(line) || /^RSP:reboot:/.test(line) || line.startsWith('DATA:NODEBULK:');
    if (!reply) return;
    // The roster itself is read by the board link; keep its end line short here.
    if (/^RSP:node(list|snapshot|config):/.test(line) && !/ERROR/.test(line)) return;
    addLine({ at: Date.now(), dir: 'in', line: line.slice(0, 200), bad: /:(ERROR|FAILED|NOT_|UNSUPPORTED|BUSY)|,(ERROR|BUSY)\b/.test(line) });
    // Something changed on the Manager: read its roster again.
    if (/^RSP:(nodeadd|noderemove|setnodesenabled|setnoderole|setnodemode|nodestopaccept):OK/.test(line) || line.startsWith('DATA:NODEBULK:')) sendTo(address, CMD.snapshot);
    // Add all is over (its result, or the Manager refused to start it).
    if (line.startsWith('DATA:NODEBULK:') || /^RSP:nodeaddall:(BUSY|ERROR)/.test(line)) set({ bulkUntil: 0 });
  });
}
