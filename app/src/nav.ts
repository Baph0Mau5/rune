// Jump to another HUD page from inside a page (e.g. SIGINT > Suspicious -> Avicide). hud.tsx listens.
let go: ((sec: string, page: string) => void) | null = null;
export const goTo = (sec: string, page: string) => go?.(sec, page);
export function onGoTo(f: (sec: string, page: string) => void) { go = f; return () => { if (go === f) go = null; }; }
