// Keypad navigation (desktop/web): the uConsole's gamepad buttons and the D-pad / arrow keys.
//
// uConsole keypad (ClockworkPI 1eaf:0024, a generic HID gamepad; no standard mapping, so
// Chromium reports buttons in evdev order): X=0 A=1 B=2 Y=3 Start=8 Select=9. Its D-pad sends
// ordinary arrow keys through the keyboard. Other gamepads (the Steam Deck, Xbox and PlayStation pads)
// use the W3C standard mapping: A open, B back, L1 / R1 previous / next tab, X hide menu, Y privacy
// mode, View hide menu, Menu Drive. The left stick moves like the D-pad, the right stick scrolls.
//
// Actions: up/down/left/right, accept (A / Enter), back (B / Escape / Backspace),
// prev/next (previous / next tab), menu (hide the menu), start (Drive > Live), privacy (privacy mode).
import { Platform } from 'react-native';

export type PadAction = 'up' | 'down' | 'left' | 'right' | 'accept' | 'back' | 'prev' | 'next' | 'menu' | 'start' | 'privacy';

const UCONSOLE: Record<number, PadAction> = { 0: 'next', 1: 'accept', 2: 'back', 3: 'prev', 8: 'start', 9: 'menu' };
const STANDARD: Record<number, PadAction> = {
  0: 'accept', 1: 'back', 2: 'menu', 3: 'privacy', 4: 'prev', 5: 'next', 8: 'menu', 9: 'start',
  12: 'up', 13: 'down', 14: 'left', 15: 'right',
};
const isUConsole = (g: Gamepad) => /1eaf|uconsole|clockwork/i.test(g.id);
const REPEAT_DELAY = 380, REPEAT_EVERY = 110; // ms, for held D-pad directions on standard pads
const STICK = 0.6;        // how far a stick must lean to count as a direction
const SCROLL_DEAD = 0.18, SCROLL_SPEED = 22; // right stick: dead zone, pixels per frame at full lean

// ---- scrolling the window under the pointer (uConsole trackball, Steam Deck trackpads) ----
// With the pointer over a window that scrolls (a page's panel, the side menu), the D-pad's up/down
// (and the Deck's right stick) scroll that window instead of moving through the menu. Only while the
// pointer is in use: moved in the last few seconds, or already scrolling that way. A pointer left
// resting over a panel (the uConsole's trackball is always somewhere) does not take the D-pad away
// from the menu.
const POINTER_FRESH_MS = 6000;
let pointer: { x: number; y: number } | null = null;
let pointerAt = 0, scrolledAt = 0;
if (Platform.OS === 'web' && typeof window !== 'undefined') {
  window.addEventListener('mousemove', (e) => { pointer = { x: e.clientX, y: e.clientY }; pointerAt = Date.now(); }, { passive: true });
  document.addEventListener('mouseleave', () => { pointer = null; });
  window.addEventListener('blur', () => { pointer = null; });
}
const scrollsY = (el: HTMLElement) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY);
/** The scrollable box under the pointer, or null (pointer outside the window, or over nothing that scrolls). */
function boxUnderPointer(): HTMLElement | null {
  if (!pointer || typeof document === 'undefined') return null;
  const now = Date.now();
  if (now - pointerAt > POINTER_FRESH_MS && now - scrolledAt > POINTER_FRESH_MS) return null;
  for (let el = document.elementFromPoint(pointer.x, pointer.y) as HTMLElement | null; el && el !== document.body; el = el.parentElement) if (scrollsY(el)) return el;
  return null;
}
/** D-pad up/down over a scrolling window: scroll it by about a third of its height. True when there
 *  was one (even at its end, so the press does not fall through to the menu). */
export function scrollUnderPointer(dir: 1 | -1): boolean {
  const box = boxUnderPointer();
  if (!box) return false;
  box.scrollBy({ top: dir * Math.max(60, Math.round(box.clientHeight * 0.35)), behavior: 'smooth' });
  scrolledAt = Date.now();
  return true;
}

/** Scroll the page's own content (the scrollable box in the content zone) by dy pixels. */
function scrollContent(dy: number) {
  const under = boxUnderPointer();
  if (under) { under.scrollBy({ top: dy }); scrolledAt = Date.now(); return; }
  const root = typeof document !== 'undefined' ? document.querySelector('[data-zone="content"]') : null;
  if (!root) return;
  const boxes = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))] as HTMLElement[];
  const box = boxes.find((el) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY));
  box?.scrollBy({ top: dy });
}

/** Poll connected gamepads and call `on` once per press (directions auto-repeat while held). */
export function watchGamepads(on: (a: PadAction) => void): () => void {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.getGamepads) return () => {};
  const held = new Map<string, number>(); // "pad:button" -> next fire time
  let raf = 0;
  const tick = (now: number) => {
    for (const g of navigator.getGamepads()) {
      if (!g || !g.connected) continue;
      const standard = g.mapping === 'standard' && !isUConsole(g);
      const map = standard ? STANDARD : UCONSOLE;
      const press = (key: string, action: PadAction | undefined, down: boolean) => {
        if (!action || !down) { held.delete(key); return; }
        const due = held.get(key);
        if (due === undefined) { on(action); held.set(key, now + REPEAT_DELAY); }
        else if (now >= due && ['up', 'down', 'left', 'right'].includes(action)) { on(action); held.set(key, now + REPEAT_EVERY); }
      };
      g.buttons.forEach((b, i) => press(`${g.index}:${i}`, map[i], b.pressed));
      if (standard && g.axes.length >= 4) {
        // Left stick: the same as the D-pad. Right stick: scroll the page.
        const [lx, ly, , ry] = g.axes;
        press(`${g.index}:ls-up`, 'up', ly < -STICK);
        press(`${g.index}:ls-down`, 'down', ly > STICK);
        press(`${g.index}:ls-left`, 'left', lx < -STICK);
        press(`${g.index}:ls-right`, 'right', lx > STICK);
        if (Math.abs(ry) > SCROLL_DEAD) scrollContent(Math.sign(ry) * (Math.abs(ry) - SCROLL_DEAD) / (1 - SCROLL_DEAD) * SCROLL_SPEED);
      }
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

/** Map a keyboard event to an action (arrow keys are the uConsole D-pad). */
export function keyAction(e: KeyboardEvent): PadAction | null {
  switch (e.key) {
    case 'ArrowUp': return 'up';
    case 'ArrowDown': return 'down';
    case 'ArrowLeft': return 'left';
    case 'ArrowRight': return 'right';
    case 'Escape': case 'Backspace': return 'back';
    default: return null;
  }
}

// ---- focus inside a page (DOM) ----

const FOCUSABLE = '[role="button"]:not([aria-disabled="true"]), [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], input, textarea, select, a[href], [tabindex="0"]';

function focusables(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.closest('[aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }).filter((el, _i, all) => !all.some((o) => o !== el && o.contains(el))); // outermost only
}

const zone = (id: string) => (typeof document !== 'undefined' ? document.querySelector(`[data-zone="${id}"]`) : null);

/** Focus the first focusable element in a zone. Returns false when it has none. */
export function enterZone(id: string): boolean {
  const root = zone(id);
  const list = root ? focusables(root) : [];
  if (!list.length) return false;
  show(list[0]);
  return true;
}

/** Move focus by `step` within the zone that holds the focused element. False at either end. */
export function moveInZone(id: string, step: 1 | -1): boolean {
  const root = zone(id);
  if (!root) return false;
  const list = focusables(root);
  const at = list.indexOf(document.activeElement as HTMLElement);
  const next = list[at < 0 ? 0 : at + step];
  if (!next) return false;
  show(next);
  return true;
}

export const focusIn = (id: string) => { const root = zone(id); return !!root && !!document.activeElement && root.contains(document.activeElement); };
export function pressFocused() { (document.activeElement as HTMLElement | null)?.click(); }
export function blurFocused() { (document.activeElement as HTMLElement | null)?.blur(); }

function show(el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
