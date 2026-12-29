// Shapes of the board link state (shared by the web and phone builds).
export type LinkStatus = 'off' | 'connecting' | 'pairing' | 'connected' | 'lost' | 'reconnecting' | 'waiting' | 'error';
export type FoundBoard = { address: string; kind?: 'sigil' | 'biscuit' | 'flipper' | 'usb' | 'dragon'; flavor?: 'ghostlink'; maker?: string; name: string; rssi: number | null; paired: boolean; connected: boolean; link: string };

export type BoardInfo = { board: string; id: string; fw: string; chip: string; screen: boolean; sd: boolean; gps: boolean; '5g': boolean; band: string; role: string; pair_open: boolean; wardrive?: boolean;
  /** T-Dongle bundle firmware: can switch to Rune Link ('mode link'). */
  bundle?: boolean;
  /** Running build (first 16 hex of its ELF SHA-256), and whether the flash has a spare slot for OTA. */
  app?: string; ota?: boolean;
  /** sigil-scope (LTE cells + Sub-GHz, fw "sigil-scope/..."): its radios and state. */
  scope?: { radio: string; cells: boolean; log: string; xtal: string } };
/** sigil-scope's LTE band choice ({"t":"region"}): auto picks the region from the first cell's country code. */
export type ScopeRegion = { mode: 'auto' | 'region' | 'bands'; region: string; bands: number[]; all: boolean;
  list?: { id: string; name: string; bands: number[] }[] };
/** An over-the-air update under way (desktop/ota.js). */
export type OtaJob = { via: 'ble' | 'wifi'; state: string; sent: number; size: number; note?: string; board: string; built?: string };
export type BoardLive = {
  address: string; name: string; status: LinkStatus; error?: string; heardAt?: number;
  /** Why a board shows as not connected when it is in range (a Flipper without its Sigil app). */
  hint?: string;
  kind?: 'sigil' | 'biscuit' | 'flipper' | 'usb' | 'dragon'; connectedAt?: number; gpsAt?: number;
  bmodel?: string; bfw?: string; bstatus?: Record<string, unknown>; bcount?: { wifi: number; ble: number; flock: number };
  // Biscuit-path boards made by others (desktop/ghostlink.js): the maker ("Umbravox", "MochiNet") and how
  // they link (Biscuit's protocol, or GhostLink: Umbravox's WarDriveGo mode, MochiBridge).
  bmfr?: string; blink?: 'biscuit' | 'ghostlink';
  wantCmd?: 'CMD:wardriveall:' | 'CMD:wardrive:' | 'CMD:wardrive5g:'; // the wardrive command to restart after a reconnect
  ghost?: { caps?: Record<string, string>; plan?: string; status?: string; health?: string; at: number };
  wantRun?: boolean; resumes?: number; // Biscuit: should be scanning; times Rune restarted it after a drop
  logged?: number; // rows Rune wrote to its own drive log from this board
  info?: BoardInfo;
  region?: ScopeRegion; // sigil-scope only
  dragon?: DragonView; // Dragon Detector over USB
  stat?: { wifi: number; ble: number; up: number; ch: number; run: boolean }; statAt?: number;
  rate?: { wifi: number; ble: number }; // per minute
  hist?: { at: number; wifi: number; ble: number }[];
  run?: boolean;
  gps?: { fix: number; sats: number; lat: number; lon: number; alt: number; spd: number };
  gpsstat?: { ev: string; data: boolean; fix?: boolean; src?: string; view?: number };
  sd?: { state: string; on: boolean; file: number; rows: number; last?: string };
  batt?: { present: boolean; pct?: number; mv: number; charging?: boolean };
  cluster?: { role: string; linked: boolean; nodes: number; id?: string; core?: string; list?: { id: string; rx: number; age: number }[] };
  /** Nodes linked to this board as a core: a Sigil cluster core's list, or the nodes a Biscuit hub relays from. */
  cnodes?: Record<string, ClusterNode>;
  cstage?: Record<string, ClusterNode>;    // an UMBRAVOX node list still arriving in "more" lines (pullcore clusterStep)
  /** UMBRAVOX handheld: its live coordinators (the nodes behind one carry `via`). */
  ccoords?: Record<string, { id: string; nodes: number; rx: number; lastAt: number }>;
  /** Biscuit only: its node role and fleet setup, as it last reported them. */
  bnodes?: BiscuitNodeCfg;
  /** The board's own channel list ({"t":"chans"}): manual list or auto (its band's table). chansAt: when it last said. */
  chans?: { mode: 'auto' | 'manual'; chans: number[] }; chansAt?: number;
  upload?: { state: string; pending?: number };
  log: string[];
};
/** One node of a core. id: the node's ID (Sigil: last 4 hex of its Wi-Fi MAC; Biscuit: its MAC).
 * rx: records the core got from it (Sigil: the core's count; Biscuit: rows Rune saw relayed this session).
 * lastAt: when it was last heard (ms). name, fw, online, batt: what a Biscuit hub reports about it, if anything. */
export type ClusterNode = { id: string; rx: number; lastAt: number; name?: string; fw?: string; online?: boolean; batt?: number;
  /** UMBRAVOX: the coordinator this node reports through; absent when the handheld runs it directly. */
  via?: string;
  /** Biscuit hub only. pending: found by discovery but not saved yet. state: the hub's word for it. listed: false once a
   * full node list from the hub left it out (removed); undefined while no list has been read. */
  pending?: boolean; state?: string; encrypted?: boolean; listed?: boolean;
  /** Biscuit snapshot record: signal the Manager hears it at, and the board type it reports. */
  rssi?: number; ntype?: 'unknown' | 'c5' | 'pro' | 'ultra';
  /** Biscuit: the last DATA:NODEEVENT for it (e.g. rejected: it asked to join but is not added) and when. */
  event?: string; eventAt?: number };
/** A Biscuit's node setup, from its DATA:NODESNAPSHOT header (or the older nodeconfig reply).
 * role: off, manager or node. maxActive: 6 = Secure (encrypted), up to 20 = Extended. known: saved nodes. */
export type BiscuitNodeCfg = { role: 'off' | 'manager' | 'node'; enabled: boolean; encrypt: boolean; maxActive: number; known: number; capacity: number; at: number };
/** One Rune Link dongle and the boards it holds links to (desktop/runelink.js info()). */
export type RuneLinkDongle = { port: string; board: string; ver: string; chip: string; mac: string; max: number; used: number; up?: number; rst?: string;
  /** T-Dongle bundle: can switch to sigil-sense. */
  bundle?: boolean;
  /** pinned: assigned to this dongle by hand (else Auto). */
  boards?: { address: string; state: string; kind?: string | null; pinned?: boolean }[] };
export type LinkState = {
  supported: boolean; scanning: boolean; found: FoundBoard[]; boards: Record<string, BoardLive>;
  passkeyFor: string | null; error?: string;
  /** Why the last pairing with this board did not stick, shown in the code box. */
  passkeyHint?: string;
  /** Set when the pairing is a numeric comparison: the number the board also shows. Confirm, don't type. */
  passkeyNumber?: number | null;
  /** A Rune Link dongle holding the board links (desktop/runelink.js), or null/absent. */
  runeLink?: { board: string; ver: string; chip: string; mac: string; max: number; port?: string; ports?: string[];
    links?: RuneLinkDongle[];
    /** Boards assigned by hand to a Rune Link that is not plugged in (mac: that dongle's). */
    waitingFor?: { address: string; mac: string }[] } | null;
  /** Over-the-air updates by board address. */
  ota?: Record<string, OtaJob>;
  /** This computer's own GPS through gpsd (desktop/gpsd.js), e.g. the uConsole's AIO v2 receiver. */
  local?: LocalGps;
};

/** gpsd's view of this computer's receiver. mode: 0/1 no fix, 2 = 2D, 3 = 3D. at: ms of the last TPV. */
export type LocalGps = {
  status: 'connecting' | 'nodevice' | 'ok' | 'down'; device: string | null; mode: number;
  lat: number | null; lon: number | null; alt: number | null; speed: number | null; time: string | null; at: number;
  seen: number | null; used: number | null; hdop: number | null;
};

/** Dragon Detector's detector view and node state (desktop/serial.js). */
export type DragonView = {
  contacts: number; alerts: number; drops: number; phase: string; wardrive: boolean;
  families: Record<string, number>;
  flagged: { ble: boolean; mac: string; rssi: number; name: string; family: string }[];
  recent: { age_s: number; count: number; last_s: number; title: string }[];
  node: null | { mode: string; phase: string; core: string; linked: boolean; channel?: number; plan?: string; dwell?: number;
    wifi?: number; ble?: number; sent?: number; failed?: number; other?: string; remembered?: string };
};
