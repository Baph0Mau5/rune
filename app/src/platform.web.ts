// Desktop (Electron) / browser implementations.
import { Conn, logUrl } from './api';

export const IS_DESKTOP = true;
/** On a Steam Deck (desktop/main.js decides): controller buttons instead of keyboard keys. ?deck=1 forces it in a browser. */
export const IS_STEAM_DECK = typeof window !== 'undefined'
  && (!!(window as any).runeDesktop?.steamDeck || /[?&]deck=1\b/.test(window.location?.search ?? ''));

/** On a ClockworkPi uConsole (desktop/main.js decides). ?uconsole=1 forces it in a browser. */
export const IS_UCONSOLE = typeof window !== 'undefined'
  && (!!(window as any).runeDesktop?.uconsole || /[?&]uconsole=1\b/.test(window.location?.search ?? ''));

export const notify = (title: string, msg: string) => window.alert(`${title}\n\n${msg}`);

export const confirmAction = (title: string, msg: string, onOk: () => void) => {
  if (window.confirm(`${title}\n\n${msg}`)) onOk();
};

/** The device answers with Content-Disposition: attachment, so this downloads without navigating
 *  away; the desktop shell shows a native "Save as" dialog. The key goes in the query because a
 *  plain link can't carry an Authorization header. */
export async function saveLog(c: Conn, path: string) {
  const a = document.createElement('a');
  a.href = `${logUrl(c, path)}?key=${encodeURIComponent(c.key)}`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const setKeepAwake = async (_on: boolean) => {};

/** The EFF's only intake for Rayhunter captures: a Signal message to ElectronicFrontierFoundation.90. */
export const EFF_SIGNAL_URL = 'https://signal.me/#eu/HZbPPED5LyMkbTxJsG2PtWc2TXxPUR1OxBMcJGLOPeeCDGPuaTpOi5cfGRY6RrGf';

/** Prep a Stingray capture for the EFF. On the desktop (desktop/main.js) this writes the note beside
 *  the capture ZIP, opens the folder and opens Signal, with the note on the clipboard so it is ready
 *  to send; the user attaches the ZIP and taps send. In a plain browser there is no folder, so it
 *  copies the note and opens Signal in a new tab. dir is one of Rune's own capture folders. */
export async function submitStingrayCapture(dir: string, note: string): Promise<{ ok: boolean; error?: string }> {
  const d = (window as any).runeDesktop;
  if (d?.submitStingray) return d.submitStingray(dir, note);
  try { await navigator.clipboard?.writeText(note); } catch { /* clipboard denied */ }
  window.open(EFF_SIGNAL_URL, '_blank', 'noopener');
  return { ok: true };
}

/** Open the folder of saved Stingray captures (desktop only; a no-op in a plain browser). */
export async function openStingrayFolder(): Promise<void> {
  await (window as any).runeDesktop?.openStingrays?.();
}
