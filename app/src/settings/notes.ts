// Release notes (GitHub Markdown) as blocks for the Updates tab. Only the parts Rune's notes use:
// headings, paragraphs, bullet and numbered lists, quotes, tables, rules, and **bold**, *italic*,
// `code` and [links](https://...). Everything else stays plain text. No HTML is ever produced:
// the page draws these as React Native text, so a release body cannot inject anything.

export type Span = { k: 'text' | 'b' | 'i' | 'code'; s: string } | { k: 'link'; s: string; href: string };
export type Block =
  | { k: 'h'; level: number; spans: Span[] }
  | { k: 'p'; spans: Span[] }
  | { k: 'li'; spans: Span[]; depth: number; n?: number }
  | { k: 'quote'; blocks: Block[] }
  | { k: 'table'; head: Span[][]; rows: Span[][][] }
  | { k: 'hr' };

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(\*[^*\s][^*\n]*?\*)|(\[[^\]\n]+\]\([^)\s]+\))/g;

/** Only web links are links: anything else (javascript:, file:, …) stays text. */
const webUrl = (u: string) => /^https?:\/\/[^\s]+$/i.test(u);

export function inline(text: string): Span[] {
  const out: Span[] = [];
  const push = (sp: Span) => {
    const last = out[out.length - 1];
    if (sp.k === 'text' && last?.k === 'text') last.s += sp.s; else if (sp.s) out.push(sp);
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    push({ k: 'text', s: text.slice(at, m.index) });
    const tok = m[0];
    if (m[1]) push({ k: 'code', s: tok.slice(1, -1) });
    else if (m[2]) push({ k: 'b', s: tok.slice(2, -2) });
    else if (m[3]) push({ k: 'i', s: tok.slice(1, -1) });
    else {
      const [, label, href] = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      push(webUrl(href) ? { k: 'link', s: label, href } : { k: 'text', s: label });
    }
    at = m.index! + tok.length;
  }
  push({ k: 'text', s: text.slice(at) });
  return out;
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));
const isSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

export function parseNotes(md: string): Block[] {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  let li: { text: string; depth: number; n?: number; indent: number } | null = null;
  const flush = () => {
    if (para.length) out.push({ k: 'p', spans: inline(para.join(' ')) });
    if (li) out.push({ k: 'li', spans: inline(li.text), depth: li.depth, ...(li.n != null ? { n: li.n } : {}) });
    para = []; li = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) { flush(); out.push({ k: 'h', level: m[1].length, spans: inline(m[2]) }); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push({ k: 'hr' }); continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      i--;
      out.push({ k: 'quote', blocks: parseNotes(q.join('\n')) });
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && isSep(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows: Span[][][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      i--;
      out.push({ k: 'table', head, rows });
      continue;
    }
    if ((m = line.match(/^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/))) {
      flush();
      const indent = m[1].length;
      li = { text: m[3], depth: Math.min(3, Math.floor(indent / 2)), indent, ...(m[2] ? { n: parseInt(m[2], 10) } : {}) };
      continue;
    }
    // A line indented past its bullet carries the bullet on (the tag notes wrap that way).
    if (li && /^\s/.test(line)) { li.text += ` ${line.trim()}`; continue; }
    if (li) flush();
    para.push(line.trim());
  }
  flush();
  return out;
}
