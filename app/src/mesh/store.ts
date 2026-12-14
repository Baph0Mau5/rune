// SIGINT > Mesh: Meshtastic / MeshCore channel messages through this computer's LoRa radio
// (desktop/mesh.js, which talks to the rune-lora service). Shared by the page.
import { useEffect, useState } from 'react';

export type Protocol = 'meshtastic' | 'meshcore';
export type MeshMsg = { time: number; protocol: Protocol; channel: string; from: string; text: string; rssi: number | null; outgoing: boolean; status: string | null; heard: number; error: string | null };
export type MeshChannel = { name: string; key?: string; builtin?: boolean; hashtag?: boolean };
export type MeshSettings = {
  region: string; mode: string; modes: string[]; preset: string; presets: string[];
  tx_enabled: boolean; tx_power_dbm: number; power_cap: number; duty: number; hop_limit: number;
  node_name: string; node_short: string; node_number: number; shown_name: string; shown_short: string;
  decode_public: boolean; channels: Record<Protocol, MeshChannel[]>; airtime_used: number; text_max: Record<Protocol, number>;
};
type Bridge = {
  state(): Promise<{ messages: MeshMsg[]; read: Record<string, number>; live: boolean; settings: MeshSettings | null; controlError?: string | null }>;
  send(p: Protocol, c: string, t: string): Promise<MeshMsg>; set(patch: Partial<Record<string, unknown>>): Promise<MeshSettings>;
  read(p: Protocol, c: string, time: number): Promise<Record<string, number>>; clear(p: Protocol, c: string): Promise<boolean>;
  onEvent(cb: (m: any) => void): () => void;
};
export const meshBridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeMesh : undefined);

type S = { messages: MeshMsg[]; read: Record<string, number>; live: boolean; settings: MeshSettings | null; loaded: boolean; controlError?: string | null };
let st: S = { messages: [], read: {}, live: false, settings: null, loaded: false, controlError: null };
const listeners = new Set<() => void>();
const publish = (p: Partial<S>) => { st = { ...st, ...p }; listeners.forEach((l) => l()); };
// Same key as desktop/mesh.js: a message is new, or an update (sent, heard N times) to one we have.
export const msgKey = (m: MeshMsg) => `${m.protocol}|${m.channel}|${m.from}|${Math.round(Number(m.time) * 1000)}|${m.text}`;
function mergeIn(list: MeshMsg[], changed: MeshMsg[]) {
  const byKey = new Map(list.map((m, i) => [msgKey(m), i]));
  const out = list.slice();
  let added = false;
  for (const m of changed) {
    const i = byKey.get(msgKey(m));
    if (i === undefined) { out.push(m); added = true; } else out[i] = m;
  }
  if (added) out.sort((a, b) => a.time - b.time);
  return out;
}
let hooked = false;
function hook() {
  const b = meshBridge();
  if (hooked || !b) return;
  hooked = true;
  b.state().then((s) => publish({ ...s, loaded: true })).catch(() => publish({ loaded: true }));
  b.onEvent((m) => {
    if (m.t === 'messages') publish({ messages: m.messages });
    else if (m.t === 'changed') publish({ messages: mergeIn(st.messages, m.messages) });
    else if (m.t === 'settings') publish({ settings: m.settings, controlError: null });
    else if (m.t === 'control') publish({ controlError: m.error });
    else if (m.t === 'live') { publish({ live: m.live }); }
  });
}
export function useMesh(): S {
  const [, bump] = useState(0);
  useEffect(() => { hook(); const l = () => bump((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return st;
}
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
export async function meshSet(patch: Record<string, unknown>) {
  try { const s = await meshBridge()!.set(patch); publish({ settings: s }); return null; } catch (e) { return clean(e); }
}
export async function meshSend(p: Protocol, c: string, t: string) {
  try { await meshBridge()!.send(p, c, t); return null; } catch (e) { return clean(e); }
}
export async function meshRead(p: Protocol, c: string, time: number) {
  const r = await meshBridge()?.read(p, c, time); if (r) publish({ read: r });
}
export const meshClear = (p: Protocol, c: string) => meshBridge()?.clear(p, c);
export const chanKey = (p: Protocol, c: string) => `${p}|${c}`;
/** A random 16-byte channel key (AES-128), base64. */
export function randomKey() {
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
}
