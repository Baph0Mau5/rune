// Boards whose wardrive counts as a Rune run. A screenless board starts scanning by itself at
// boot, so a board that is already running when it connects does not start a run in Rune: it
// counts once Rune starts it (a Start button, Start everything), or once it is seen stopped and
// then started while connected (from its own screen). Cleared when the run ends.
const claimed = new Set<string>();
export const claimBoard = (a: string) => { claimed.add(a); };
export const releaseBoard = (a: string) => { claimed.delete(a); };
export const isClaimed = (a: string) => claimed.has(a);
export const releaseAllBoards = () => claimed.clear();
