// Native: OS keychain/keystore, readable by the background GPS task after first unlock.
import * as SecureStore from 'expo-secure-store';

const OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
export const getSecret = (k: string) => SecureStore.getItemAsync(k, OPTS);
export const setSecret = (k: string, v: string) => SecureStore.setItemAsync(k, v, OPTS);
