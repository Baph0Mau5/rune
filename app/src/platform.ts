// Native (iOS/Android) implementations of dialogs, log export and keep-awake.
import { Alert, Share } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { authHeader, Conn, logUrl } from './api';

export const IS_DESKTOP = false;
export const IS_STEAM_DECK = false;
export const IS_UCONSOLE = false;

export const notify = (title: string, msg: string) => Alert.alert(title, msg);

export const confirmAction = (title: string, msg: string, onOk: () => void) =>
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: 'OK', style: 'destructive', onPress: onOk }]);

/** Download a log from the wardriver and open the share sheet (Files, Drive, WiGLE, …). */
export async function saveLog(c: Conn, path: string) {
  const dir = new Directory(Paths.cache, 'sigil');
  dir.create({ idempotent: true, intermediates: true });
  const dest = new File(dir, path.split('/').pop()!);
  if (dest.exists) dest.delete();
  const f = await File.downloadFileAsync(logUrl(c, path), dest, { headers: authHeader(c) });
  await Sharing.shareAsync(f.uri, { dialogTitle: path });
}

export const setKeepAwake = (on: boolean) => (on ? activateKeepAwakeAsync('sigil') : deactivateKeepAwake('sigil'));

/** The EFF's only intake for Rayhunter captures: a Signal message to ElectronicFrontierFoundation.90. */
export const EFF_SIGNAL_URL = 'https://signal.me/#eu/HZbPPED5LyMkbTxJsG2PtWc2TXxPUR1OxBMcJGLOPeeCDGPuaTpOi5cfGRY6RrGf';

/** Prep a Stingray capture for the EFF: open the share sheet with the capture ZIP (when it is on the
 *  device) so the user can send it over Signal, then share the submission note as text to go with it.
 *  dir is the capture folder holding capture.zip. */
export async function submitStingrayCapture(dir: string, note: string): Promise<{ ok: boolean; error?: string }> {
  try {
    if (dir) {
      const zip = new File(dir, 'capture.zip');
      if (zip.exists) await Sharing.shareAsync(zip.uri, { dialogTitle: 'Submit to EFF via Signal' });
    }
    await Share.share({ message: note });
    return { ok: true };
  } catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
}

/** No separate "open folder" on mobile: captures are shared straight from submitStingrayCapture. */
export async function openStingrayFolder(): Promise<void> {}
