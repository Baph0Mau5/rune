// Profile state: the username and equipped board art (desktop/profile.js keeps them in
// <userData>/profile.json), the counts behind the XP, each site's stats, and your own board pictures.
import { useEffect, useState } from 'react';
import { Stats, levelOf, totalXp } from './xp';

export type CharacterCard = { name: string; level?: number; className?: string; faction?: string; color?: string; sprite?: string; hp?: number; attack?: number; armor?: number; speed?: number };
export type SiteStats = { ok: boolean; text?: string; user?: string; fields?: Record<string, string | number>; card?: CharacterCard };
export type ProfileState = {
  username: string; equipped: Record<string, string>;
  stats: Stats | null; counting: boolean; statsError: string;
  sites: Record<string, SiteStats> | null; sitesLoading: boolean;
  art: Record<string, Record<string, string>>;
  loaded: boolean;
};
type Bridge = {
  profileGet(): Promise<{ username: string; equipped: Record<string, string> }>;
  profileSet(p: { username?: string; equipped?: Record<string, string> }): Promise<{ username: string; equipped: Record<string, string> }>;
  profileStats(): Promise<Stats>; profileSites(force?: boolean): Promise<Record<string, SiteStats>>;
  profileArt(): Promise<Record<string, Record<string, string>>>; profileArtOpen(): Promise<string>;
};
export const profileBridge = (): Bridge | undefined => {
  const d = typeof window !== 'undefined' ? (window as any).runeDesktop : undefined;
  return d?.profileGet ? d : undefined;
};
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

let state: ProfileState = { username: '', equipped: {}, stats: null, counting: false, statsError: '', sites: null, sitesLoading: false, art: {}, loaded: false };
const listeners = new Set<(s: ProfileState) => void>();
const set = (p: Partial<ProfileState>) => { state = { ...state, ...p }; listeners.forEach((l) => l(state)); };
export const getProfile = () => state;
export function useProfile(): ProfileState {
  const [s, setS] = useState(state);
  useEffect(() => { listeners.add(setS); setS(state); return () => { listeners.delete(setS); }; }, []);
  return s;
}
/** The level now, or null before the first count. */
export const currentLevel = (s: ProfileState = state) => (s.stats ? levelOf(totalXp(s.stats)) : null);

let started = false;
/** Load the profile and count once; again when asked (refresh) or every 5 minutes while open. */
export async function loadProfile() {
  const b = profileBridge();
  if (!b) { set({ loaded: true }); return; }
  if (!started) {
    started = true;
    try { set({ ...(await b.profileGet()), loaded: true }); } catch { set({ loaded: true }); }
    b.profileArt().then((art) => set({ art }), () => {});
    setInterval(() => { refreshStats(); }, 5 * 60 * 1000);
  }
  refreshStats();
}
export async function refreshStats() {
  const b = profileBridge();
  if (!b || state.counting) return;
  set({ counting: true, statsError: '' });
  try { set({ stats: await b.profileStats(), counting: false }); } catch (e) { set({ counting: false, statsError: clean(e) }); }
}
export async function loadSites(force = false) {
  const b = profileBridge();
  if (!b || state.sitesLoading) return;
  set({ sitesLoading: true });
  try { set({ sites: await b.profileSites(force), sitesLoading: false }); } catch (e) { set({ sitesLoading: false, sites: { error: { ok: false, text: clean(e) } } }); }
}
export async function setUsername(username: string) {
  const b = profileBridge(); if (!b) return;
  set(await b.profileSet({ username }));
}
export async function equip(board: string, tier: string) {
  const b = profileBridge(); if (!b) return;
  set(await b.profileSet({ equipped: { ...state.equipped, [board]: tier } }));
}
export async function reloadArt() { const b = profileBridge(); if (b) set({ art: await b.profileArt() }); }
export const openArtFolder = () => profileBridge()?.profileArtOpen();

// While a war drive breakdown is open (devices/debrief.tsx) it shows the run's level-ups itself, so
// the usual level-up card stays quiet.
let levelHeld = false;
export const levelUpHeld = () => levelHeld;
export function holdLevelUp(on: boolean) { levelHeld = on; }
