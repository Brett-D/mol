/**
 * Search, filters and sorting for buddy icons and GIFs (the icon picker, the phone picker and the GIF
 * picker's Buddy Icons tab all use this). Pure functions, so they're easy to test.
 */

export type IconSource = 'builtin' | 'mine' | 'community';

export interface IconEntry {
  /** 'b:<id>' for built-ins, 'lib:<id>' for library items (also the pick-count key). */
  key: string;
  src: string;
  caption: string;
  /** Original file name or library name, also searched. */
  file?: string;
  category: string;
  /** Screen or display name of whoever shared it. */
  uploader?: string;
  ownerId?: string;
  source: IconSource;
  createdAt: number;
  libraryId?: string;
  mime?: string;
  /** Built-ins flagged as classics. */
  popular?: boolean;
  title?: string;
}

/** 'classic' is the curated sectioned page (the icon picker's default); searching it sorts like 'popular'. */
export type IconSort = 'classic' | 'popular' | 'newest' | 'az';

export interface IconQuery {
  text: string;
  /** 'all', 'mine', 'community', 'builtin', or 'cat:<category>'. */
  chip: string;
  animatedOnly: boolean;
  sort: IconSort;
}

export const EMPTY_QUERY: IconQuery = { text: '', chip: 'all', animatedOnly: false, sort: 'popular' };

/** Lower case without accents ("Café" → "cafe"); keeps one output character per input character. */
export function fold(s: string): string {
  let out = '';
  for (const ch of s) out += foldChar(ch);
  return out;
}

function foldChar(ch: string): string {
  const f = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // Keep positions lined up with the original for highlighting.
  return f.length === 1 ? f : ch.toLowerCase().length === 1 ? ch.toLowerCase() : ch;
}

export const tokens = (q: string) => fold(q).split(/[\s_\-.]+/).filter(Boolean);

const hay = (e: IconEntry) => fold([e.caption, e.file ?? '', e.category, e.uploader ?? ''].join(' \u0000 '));

/** Every word typed appears somewhere (caption, file name, category or uploader); partial words count. */
export function matches(e: IconEntry, q: string): boolean {
  const t = tokens(q);
  if (!t.length) return true;
  const h = hay(e);
  return t.every((w) => h.includes(w));
}

/** Splits a caption into plain and highlighted parts for the words typed. */
export function highlight(text: string, q: string): { text: string; hit: boolean }[] {
  const t = tokens(q);
  if (!t.length) return [{ text, hit: false }];
  const chars = [...text];
  const folded = chars.map(foldChar);
  const flat = folded.join('');
  const mark = new Array<boolean>(chars.length).fill(false);
  for (const w of t) {
    for (let i = flat.indexOf(w); i >= 0; i = flat.indexOf(w, i + 1)) for (let j = i; j < i + w.length && j < mark.length; j++) mark[j] = true;
  }
  const out: { text: string; hit: boolean }[] = [];
  chars.forEach((c, i) => {
    const last = out[out.length - 1];
    if (last && last.hit === mark[i]) last.text += c;
    else out.push({ text: c, hit: mark[i] });
  });
  return out;
}

export function chipMatches(e: IconEntry, chip: string): boolean {
  if (chip === 'all') return true;
  if (chip === 'mine' || chip === 'community' || chip === 'builtin') return e.source === chip;
  if (chip.startsWith('cat:')) return fold(e.category) === fold(chip.slice(4));
  return true;
}

/** The chips to offer: the fixed ones, then every category that has something in it. */
export function chipsFor(entries: IconEntry[]): { id: string; label: string }[] {
  const cats = new Map<string, string>();
  for (const e of entries) if (e.category && !cats.has(fold(e.category))) cats.set(fold(e.category), e.category);
  const has = (s: IconSource) => entries.some((e) => e.source === s);
  return [
    { id: 'all', label: 'All' },
    ...[...cats.values()].sort((a, b) => a.localeCompare(b)).map((c) => ({ id: `cat:${c}`, label: c })),
    ...(has('mine') ? [{ id: 'mine', label: 'Mine' }] : []),
    ...(has('community') ? [{ id: 'community', label: 'Community' }] : []),
  ];
}

export function filterIcons(
  entries: IconEntry[],
  q: IconQuery,
  opts: { popularity?: Record<string, number>; animated?: (e: IconEntry) => boolean | undefined } = {},
): IconEntry[] {
  const pop = opts.popularity ?? {};
  const list = entries.filter(
    (e) => chipMatches(e, q.chip) && matches(e, q.text) && (!q.animatedOnly || opts.animated?.(e) !== false),
  );
  const az = (a: IconEntry, b: IconEntry) => a.caption.localeCompare(b.caption, undefined, { sensitivity: 'base' });
  const score = (e: IconEntry) => (pop[e.key] ?? 0) + (e.popular ? 0.5 : 0);
  if (q.sort === 'az') return list.sort(az);
  if (q.sort === 'newest') return list.sort((a, b) => b.createdAt - a.createdAt || az(a, b));
  // Stable for equal scores, so the curated order of built-ins is kept.
  return list.map((e, i) => ({ e, i, s: score(e) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.e);
}

/** Whether a GIF / PNG / WebP file has more than one frame (reads only the headers and block structure). */
export function isAnimatedImage(b: Uint8Array): boolean {
  const ascii = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
  if (ascii(0, 3) === 'GIF') {
    let p = 13;
    if (b[10] & 0x80) p += 3 * (1 << ((b[10] & 7) + 1));
    let frames = 0;
    const skipSub = () => {
      while (p < b.length && b[p] !== 0) p += b[p] + 1;
      p++;
    };
    while (p < b.length) {
      const t = b[p++];
      if (t === 0x21) {
        p++;
        skipSub();
      } else if (t === 0x2c) {
        if (++frames > 1) return true;
        const flags = b[p + 8];
        p += 9;
        if (flags & 0x80) p += 3 * (1 << ((flags & 7) + 1));
        p++;
        skipSub();
      } else break;
    }
    return false;
  }
  if (b[0] === 0x89 && ascii(1, 3) === 'PNG') {
    for (let p = 8; p + 8 <= b.length; ) {
      const len = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
      const type = ascii(p + 4, 4);
      if (type === 'acTL') return true;
      if (type === 'IDAT') return false;
      p += 12 + len;
    }
    return false;
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return ascii(12, 4) === 'VP8X' && !!(b[20] & 0x02);
  return false;
}
