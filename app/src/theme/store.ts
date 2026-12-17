// The theme in use (Settings > Theme) and the user's saved themes, kept in browser storage.
//
// useTheme() in ui.tsx reads the current palette directly (it is not a React hook, so the many places
// that call it stay legal anywhere). App.tsx subscribes here and re-renders the whole tree on a change;
// nothing in Rune is memoised, so every page repaints in the new colours at once.
import { useEffect, useState } from 'react';
import { derive, fixTheme, Palette, parseTheme, serializeTheme, STOCK, Theme } from './palette';

const KEY = 'rune.theme';
const LIB = 'rune.themes';

function load(): Theme {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const r = parseTheme(raw); if (r.ok) return fixTheme(r.theme); }
  } catch { /* storage blocked */ }
  return STOCK;
}

let theme: Theme = load();
let palette: Palette = derive(theme);
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version++; listeners.forEach((l) => l()); };

export const getTheme = () => theme;
export const getPalette = () => palette;
export function subscribeTheme(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }

// Storing is put off a moment: dragging the colour picker sends many changes a second, and a theme
// with a picture is half a megabyte of text.
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveFailed = false;
function flush() {
  saveTimer = null;
  let ok = true;
  try { if (theme === STOCK) localStorage.removeItem(KEY); else localStorage.setItem(KEY, serializeTheme(theme)); }
  catch { ok = false; }
  if (ok !== !saveFailed) { saveFailed = !ok; emit(); }
}
// Closing Rune inside that moment still keeps the last change.
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('beforeunload', () => { if (saveTimer) { clearTimeout(saveTimer); flush(); } });
/** True when the last theme could not be stored (storage full): it shows now but is gone after a restart. */
export const themeSaveFailed = () => saveFailed;

/** Use t now; `keep` (default) also stores it for the next start. */
export function setTheme(t: Theme, keep = true) {
  theme = t;
  palette = derive(t);
  emit();
  if (!keep) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
/** Back to Rune as it ships. */
export const resetTheme = () => setTheme(STOCK);

/** Re-render on every theme change (App.tsx; the builder). */
export function useThemeVersion(): number {
  const [, set] = useState(version);
  useEffect(() => subscribeTheme(() => set(version)), []);
  return version;
}
/** The current theme spec, re-rendering on change. */
export function useThemeSpec(): Theme { useThemeVersion(); return theme; }

// ---------- the user's saved themes ----------

let library: Theme[] = (() => {
  try {
    const arr = JSON.parse(localStorage.getItem(LIB) || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.map((x) => parseTheme(JSON.stringify(x))).flatMap((r) => (r.ok ? [r.theme] : []));
  } catch { return []; }
})();
const libListeners = new Set<() => void>();

export const getLibrary = () => library;
function storeLibrary(next: Theme[]): boolean {
  try { localStorage.setItem(LIB, JSON.stringify(next)); } catch { return false; }
  library = next;
  libListeners.forEach((l) => l());
  return true;
}
/** Save t under its name (replacing one of the same name). False if storage is full. */
export const saveToLibrary = (t: Theme) => storeLibrary([t, ...library.filter((x) => x.name !== t.name)].slice(0, 30));
export const removeFromLibrary = (name: string) => storeLibrary(library.filter((x) => x.name !== name));
export function useLibrary(): Theme[] {
  const [l, set] = useState(library);
  useEffect(() => { const f = () => set(library); libListeners.add(f); return () => { libListeners.delete(f); }; }, []);
  return l;
}
