// Files for Settings > Theme (desktop/web): choosing a picture, opening and saving a theme file.
// The picture is shrunk and re-encoded here, so a 20 MB photo becomes a few hundred kB that fits in
// browser storage and in a theme file someone can pass around.
import { Platform } from 'react-native';
import { serializeTheme, Theme } from './palette';

export const CAN_FILES = Platform.OS === 'web' && typeof document !== 'undefined';
const MAX_W = 1920, MAX_H = 1080, QUALITY = 0.82;

/** Ask for a file; resolves null if the person cancels. */
function choose(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** A picture from disk as a JPEG data: URL no bigger than 1920x1080. */
export async function choosePicture(): Promise<string | null> {
  if (!CAN_FILES) return null;
  const f = await choose('image/png,image/jpeg,image/webp');
  if (!f) return null;
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new window.Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('That picture could not be read.'));
      i.src = url;
    });
    const s = Math.min(1, MAX_W / img.naturalWidth, MAX_H / img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', QUALITY);
  } finally { URL.revokeObjectURL(url); }
}

/** The text of a theme file from disk. */
export async function chooseThemeFile(): Promise<string | null> {
  if (!CAN_FILES) return null;
  const f = await choose('.json,.runetheme,application/json');
  if (!f) return null;
  if (f.size > 8_000_000) throw new Error('That file is too big to be a theme.');
  return f.text();
}

const FONT_TYPES: Record<string, string> = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
export const MAX_FONT_BYTES = 1_000_000;

/** A font file from disk, as a data URL a theme can carry (TTF, OTF, WOFF or WOFF2, up to 1 MB). */
export async function chooseFontFile(): Promise<{ data: string; name: string } | null> {
  if (!CAN_FILES) return null;
  const f = await choose('.ttf,.otf,.woff,.woff2');
  if (!f) return null;
  const ext = (f.name.split('.').pop() ?? '').toLowerCase();
  const type = FONT_TYPES[ext];
  if (!type) throw new Error('That is not a font file (TTF, OTF, WOFF or WOFF2).');
  if (f.size > MAX_FONT_BYTES) throw new Error('That font is over 1 MB. Try the WOFF2 version of it, which is smaller.');
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { data: `data:${type};base64,${btoa(bin)}`, name: f.name.replace(/\.[^.]+$/, '').slice(0, 40) };
}

/** Save a theme file (the desktop app shows its Save dialog). */
export function saveThemeFile(t: Theme) {
  if (!CAN_FILES) return;
  const blob = new Blob([serializeTheme(t)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(t.name || 'theme').replace(/[^\w\- ]+/g, '').trim() || 'theme'}.runetheme.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
