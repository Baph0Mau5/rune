// Native (iOS/Android) implementations of dialogs, log export and keep-awake.
import { Alert } from 'react-native';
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
