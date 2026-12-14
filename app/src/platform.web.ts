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
