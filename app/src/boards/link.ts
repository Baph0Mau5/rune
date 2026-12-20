// Phones: the Bluetooth link comes with the phone build (react-native-ble-plx). Same API as link.web.ts.
import type { LinkState } from './types';
export type { BoardLive, FoundBoard, LinkState, LinkStatus, LocalGps } from './types';

const state: LinkState = { supported: false, scanning: false, found: [], boards: {}, passkeyFor: null };
export const getLink = () => state;
export function subscribeLink(cb: (s: LinkState) => void) { cb(state); return () => {}; }
export function startLink() {}
const none = async (..._a: unknown[]) => {};
export const scan = none, connectBoard = none, disconnectBoard = none, sendTo = none, startDrive = none, stopDrive = none, givePasskey = none, subghzCommand = none;
export const confirmPairing = none, assignToLink = none, balanceLinks = none;
export const tapBiscuit = (_cb: (address: string, line: string) => void) => () => {};
export const connected = (s: LinkState) => Object.values(s.boards).filter((b) => b.status === 'connected');
export const LOCAL_GPS = 'local-gps';
export const LOCAL_GPS_NAME = 'this computer';
export const bestFix = (): { lat: number; lon: number; alt: number; from: string } | null => null;
