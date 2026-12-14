// Where Rune keeps its logs, for the text on pages that name a folder ("Saving to ~/Documents/Rune/lora/…").
// Settings > Log storage can move it (desktop/storage.js); read once at start, since a move only
// takes effect when Rune restarts.
let root = '~/Documents/Rune';
if (typeof window !== 'undefined') (window as any).runeStorage?.state().then((s: any) => { if (s?.shown) root = s.shown; }).catch(() => {});
/** The Rune log folder, or a folder in it: logDir('lora') → "~/Documents/Rune/lora". */
export const logDir = (sub?: string) => (sub ? `${root}/${sub}` : root);
