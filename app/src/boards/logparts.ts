// A log written in parts, so no part outgrows what the upload services take: WDGWars takes a CSV of
// up to 40 MB and WarDrift up to 50 MB, so a part ends before 39 MB (decimal, under both caps however
// they count a megabyte) and the next starts with the same header. Parts are named after the first:
// rune_2026-12-27_12-01-28.csv, then rune_2026-12-27_12-01-28_2.csv, _3.csv and so on.
//
// Rows are queued per part and written in order; a write that fails stays queued for the next flush.

export const PART_MAX_BYTES = 39 * 1000 * 1000;

const enc = new TextEncoder();
export const byteLen = (s: string) => enc.encode(s).length;
export const partName = (first: string, part: number) => (part <= 1 ? first : first.replace(/(\.csv)?$/i, `_${part}.csv`));

export class PartedLog {
  part = 1;
  bytes = 0;
  path?: string;
  private queue: { file: string; text: string }[] = [];
  private writing = false;
  private readonly headerBytes: number;

  constructor(private readonly first: string, private readonly header: string,
    private readonly write: (file: string, text: string) => Promise<string>, private readonly max = PART_MAX_BYTES) {
    this.headerBytes = byteLen(header);
    this.push(header, this.headerBytes);
  }

  get file() { return partName(this.first, this.part); }

  /** Queue one row (or several, ending in a line break); starts a new part when this one would pass the cap. */
  add(rows: string) {
    const n = byteLen(rows);
    if (this.bytes + n > this.max && this.bytes > this.headerBytes) {
      this.part++;
      this.bytes = 0;
      this.push(this.header, this.headerBytes);
    }
    this.push(rows, n);
  }

  get pending() { return this.queue.length > 0; }

  /** Write what is queued, oldest part first. */
  async flush() {
    if (this.writing) return;
    this.writing = true;
    try {
      while (this.queue.length) {
        const q = this.queue.shift()!;
        try { this.path = await this.write(q.file, q.text); }
        catch (e) {
          if (this.queue[0]?.file === q.file) this.queue[0].text = q.text + this.queue[0].text;
          else this.queue.unshift(q);
          throw e;
        }
      }
    } finally { this.writing = false; }
  }

  private push(text: string, n: number) {
    const file = this.file, last = this.queue[this.queue.length - 1];
    if (last && last.file === file) last.text += text; else this.queue.push({ file, text });
    this.bytes += n;
  }
}
