// The @font-face rules that put a theme's font in place of Rune's (web and desktop). Pure: fonts.ts injects them.
// It works by reusing the family names Rune already asks for (ui.tsx: MONO, SANS, PIXEL...), declared after
// expo-font's own rules, so the browser takes the newer face and no component changes.

/** Every family Rune draws text with (App.tsx useFonts). */
export const ALL_FAMILIES = ['PlexMono', 'PlexMonoMedium', 'PlexMonoSemiBold', 'PlexSerifBold', 'SpaceGrotesk', 'SpaceGroteskMedium', 'SpaceGroteskBold', 'Silkscreen'];
/** UMBRAVOX pixel takes the display face, labels, numbers, buttons and the menu; body text stays IBM Plex Mono to stay readable. */
export const PIXEL_FAMILIES = ['Silkscreen', 'PlexMonoMedium', 'PlexMonoSemiBold', 'SpaceGroteskMedium', 'SpaceGroteskBold'];

const DATA = /^data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]+$/i;

/** pixelSrc: the CSS src of the loaded UmbravoxPixel face (null until it has loaded). */
export function fontCss(pick: { kind: string; data?: string } | undefined, pixelSrc: string | null): string {
  let src: string | null = null, fams: string[] = [];
  if (pick?.kind === 'pixel' && pixelSrc) { src = pixelSrc; fams = PIXEL_FAMILIES; }
  else if (pick?.kind === 'file' && typeof pick.data === 'string' && DATA.test(pick.data)) { src = `url("${pick.data}")`; fams = ALL_FAMILIES; }
  if (!src) return '';
  return fams.map((f) => `@font-face{font-family:'${f}';src:${src};font-display:block}`).join('\n');
}
