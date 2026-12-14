// iOS/Android: phones use their built-in GPS (see gps.ts), so the USB-dongle reader is desktop-only.
import type { Fix } from './nmea';

export const DONGLE_SUPPORTED = false;
export const BAUDS = [4800, 9600, 38400, 115200];
export type DongleState = {
  status: 'off' | 'choosing' | 'connecting' | 'reading' | 'error';
  port?: string; baud: number; fix?: Fix; sentences: number; sent: number; lastSendError?: string; error?: string;
};
export type PickerPort = { portId: string; portName: string; displayName?: string; vendorId?: string; productId?: string };
export const subscribeDongle = (cb: (s: DongleState) => void) => { cb({ status: 'off', baud: 9600, sentences: 0, sent: 0 }); return () => {}; };
export const connectDongle = async (_baud: number) => {};
export const disconnectDongle = async (_forget = true) => {};
export const autoStartDongle = async () => {};
export const desktopBridge: { onSerialPorts(cb: (p: PickerPort[]) => void): void; chooseSerialPort(id: string): void } | undefined = undefined;
export const labelPickerPort = (p: PickerPort) => p.portName;
export const isLikelyGps = (_p: PickerPort) => false;
