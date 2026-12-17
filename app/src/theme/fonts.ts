// Puts the theme's font in place (web and desktop; elsewhere Rune keeps its own fonts). See fontcss.ts.
import { Platform } from 'react-native';
import type { FontPick } from './palette';
import { fontCss } from './fontcss';

const WEB = Platform.OS === 'web' && typeof document !== 'undefined';
export const PIXEL_FONT = 'UmbravoxPixel'; // loaded by App.tsx; also holds the runes at U+E000..U+E00F

/** The src of the loaded UmbravoxPixel face, read back from the rule expo-font injected. */
function pixelSrc(): string | null {
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of Array.from(rules)) {
      const fam = (r as CSSFontFaceRule).style?.getPropertyValue?.('font-family')?.replace(/["']/g, '').trim();
      if (r.constructor?.name === 'CSSFontFaceRule' && fam === PIXEL_FONT) return (r as CSSFontFaceRule).style.getPropertyValue('src') || null;
    }
  }
  return null;
}

/** Call after the fonts have loaded and whenever the theme's font changes: the rules go last in <head>. */
export function applyFont(pick: FontPick | undefined) {
  if (!WEB) return;
  document.getElementById('rune-font')?.remove();
  const css = fontCss(pick, pick?.kind === 'pixel' ? pixelSrc() : null);
  if (!css) return;
  const el = document.createElement('style');
  el.id = 'rune-font';
  el.textContent = css;
  document.head.appendChild(el);
}
