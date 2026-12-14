// What kind of device a capture is, for the war drive breakdown (devices/debrief.tsx). Surveillance
// and attack gear come from the SIGINT > Suspicious signatures (suspicious.ts); everyday devices from
// Wi-Fi network names and Bluetooth names. Names are all Rune has after the fact, so a device that
// advertises without one (an AirTag, most phones) is not counted: these are floors, not totals.
import { matchBle, matchWifi } from './suspicious';
import type { SusType } from './suspicious';

export type KindId = SusType | 'tracker' | 'toy' | 'headphones' | 'speaker' | 'wearable' | 'phone' | 'car' | 'tv' | 'printer';

const PINK = '#ff246e', AMBER = '#ffb020', SLATE = '#7f8aa3';
/** In the order the breakdown lists them: surveillance, attack tools, then everyday devices. */
export const KINDS: { id: KindId; label: string; color: string }[] = [
  { id: 'flock', label: 'Flock', color: PINK },
  { id: 'alpr', label: 'ALPRs', color: PINK },
  { id: 'axon', label: 'Body cams', color: PINK },
  { id: 'raven', label: 'ShotSpotter', color: PINK },
  { id: 'glasses', label: 'Camera glasses', color: PINK },
  { id: 'drone', label: 'Drones', color: PINK },
  { id: 'flipper', label: 'Flipper Zeros', color: AMBER },
  { id: 'pineapple', label: 'Pineapples', color: AMBER },
  { id: 'skimmer', label: 'Skimmers', color: AMBER },
  { id: 'tracker', label: 'Trackers', color: '#FF8A1F' },
  { id: 'toy', label: 'Adult toys', color: '#ff5fd2' },
  { id: 'headphones', label: 'Headphones', color: '#00e5ff' },
  { id: 'speaker', label: 'Speakers', color: '#4fb8ff' },
  { id: 'wearable', label: 'Wearables', color: '#A45CFF' },
  { id: 'phone', label: 'Phones', color: '#C9A6FF' },
  { id: 'car', label: 'Cars', color: '#C8FF2E' },
  { id: 'tv', label: 'TVs & streamers', color: SLATE },
  { id: 'printer', label: 'Printers', color: SLATE },
  { id: 'camera', label: 'Security cams', color: SLATE },
  { id: 'ring', label: 'Doorbells', color: SLATE },
];

// Bluetooth names. Short exact names (Lush, Nora) only match whole, so a word inside a longer name
// does not count.
const BLE: [KindId, RegExp][] = [
  ['toy', /^LVS-|lovense|we-?vibe|satisfyer|kiiroo|svakom|^lelo\b|magic ?motion|vibease|mysteryvibe|the ?handy|^onyx\b|^keon\b|^pearl ?2\b|^(lush|nora|hush|domi|gush|ferri|osci|calor|hyphy|dolce|tenuto|ambi|solace|flexer|vulse|ridge|max ?2|edge ?2)( ?\d)?$/i],
  ['tracker', /^tile\b|chipolo|smart ?tag|airtag|pebblebee|^nut\b|trackr|^cube (pro|shadow|air)|find ?my|^tracker\b|smarttrack|jiobit/i],
  ['speaker', /^jbl (flip|charge|go|clip|xtreme|boombox|pulse|partybox)|wonderboom|\bboom ?\d|sonos|soundlink|^echo\b|speaker|soundcore (motion|flare|boom)|^bose (home|portable)|marshall|^tribit|beosound|beoplay a/i],
  ['headphones', /airpods|beats|^bose|quietcomfort|^le[-_ ]?w[hf]-|^w[hf]-\d|buds|jabra|sennheiser|momentum|skullcandy|soundcore|^liberty|powerbeats|nothing ear|^ear ?\(|raycon|headphone|headset|earbud|earphone|shokz|plantronics|voyager|^jbl|^tozo|soundpeats|^beoplay/i],
  ['wearable', /fitbit|^(charge|versa|sense|inspire|luxe) ?\d|garmin|forerunner|fenix|^venu|^vivo(active|move|smart|fit)|instinct|watch|mi (smart )?band|amazfit|whoop|oura|^gt[rs] ?\d|^polar |suunto|coros/i],
  ['tv', /\[tv\]|\btv\b|roku|fire ?tv|chromecast|bravia|vizio|hisense|^\[lg\]/i],
  ['car', /^(tesla|model [3sxy]\b|fordpass|sync\b|uconnect|toyota|lexus|honda|acura|hyundai|kia|subaru|mazda|chevrolet|chevy|gmc|cadillac|buick|volkswagen|vw\b|bmw|mercedes|mb bluetooth|audi|nissan|infiniti|jeep|dodge|chrysler|volvo|porsche|rivian)|my ?car|car ?(multimedia|kit|audio)|carplay/i],
  ['phone', /iphone|ipad|^galaxy (s|a|z|note|tab)|^pixel ?\d|^moto\b|oneplus|^redmi|^poco\b|^xiaomi/i],
];
// Wi-Fi network names.
const WIFI: [KindId, RegExp][] = [
  ['drone', /^(dji|tello|mavic|skydio|autel|anafi|parrot)/i],
  ['tv', /^\[tv\]|^direct-..-(roku|bravia|.*\btv\b)|roku|chromecast|fire ?tv|vizio/i],
  ['printer', /^direct-..-|^hp-print|^epson|^canon_|^brother/i],
  ['car', /^(tesla|mychevrolet|mygmc|mybuick|mycadillac|sync ?\d|fordpass|toyota|lexus|audi|vw[_ -]|volkswagen|bmw|mb ?hotspot|mercedes|jeep|uconnect|honda|hyundai|kia|subaru|nissan|mazda|volvo|porsche)/i],
  ['phone', /iphone|ipad|^android_?ap|^galaxy (s|a|z|note)|^pixel ?\d|^moto\b|^oneplus|^redmi|^poco\b/i],
];

const first = (rules: [KindId, RegExp][], s: string) => { for (const [k, re] of rules) if (re.test(s)) return k; return null; };

/** The kind of one Wi-Fi network or Bluetooth device, or null when the name says nothing. */
export function kindOf(k: 'wifi' | 'ble', id: string, name: string): KindId | null {
  const n = (name || '').trim();
  if (k === 'wifi') {
    const h = matchWifi(id || '', n);
    if (h) return h.type;
    return n ? first(WIFI, n) : null;
  }
  if (!n) return null;
  const h = matchBle(n);
  if (h) return h.type;
  return first(BLE, n);
}
