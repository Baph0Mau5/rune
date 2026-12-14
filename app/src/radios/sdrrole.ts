// What the RTL-SDR does: Sub-GHz (rtl_433) or ADS-B (dump1090). One dongle, one job at a time
// (desktop/sdrrole.js). Starting either from its page takes the dongle; the other one stops.
import { useEffect, useState } from 'react';

export type SdrRole = 'subghz' | 'adsb';
type Bridge = { get(): Promise<SdrRole | null>; set(r: SdrRole): Promise<SdrRole> };
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeSdrRole : undefined);

let role: SdrRole | null = null;
const listeners = new Set<(r: SdrRole | null) => void>();
const publish = (r: SdrRole | null) => { role = r; listeners.forEach((l) => l(r)); };
let loaded = false;
function load() {
  if (loaded) return;
  loaded = true;
  bridge()?.get().then((r) => publish(r)).catch(() => {});
}

export const getSdrRole = () => role;
export function useSdrRole(): SdrRole | null {
  const [r, setR] = useState(role);
  useEffect(() => { load(); listeners.add(setR); setR(role); return () => { listeners.delete(setR); }; }, []);
  return r;
}
/** Give the RTL-SDR to Sub-GHz or ADS-B. Whatever had it stops. */
export async function setSdrRole(r: SdrRole) {
  const b = bridge();
  if (!b) return;
  publish(await b.set(r));
}
