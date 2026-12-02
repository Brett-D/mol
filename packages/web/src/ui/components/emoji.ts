/** Unicode emoji for the picker's Emoji tab. The list itself is lazy-loaded from emoji-data.ts. */

export const EMOJI_GROUPS = [
  { name: 'Smileys & People', icon: '😀' },
  { name: 'Animals & Nature', icon: '🐻' },
  { name: 'Food & Drink', icon: '🍔' },
  { name: 'Activities', icon: '⚽' },
  { name: 'Travel & Places', icon: '🚗' },
  { name: 'Objects', icon: '💡' },
  { name: 'Symbols', icon: '🔣' },
  { name: 'Flags', icon: '🏁' },
] as const;

export interface Emoji {
  /** The emoji text. */
  e: string;
  /** Unicode name, e.g. "slice of pizza". */
  n: string;
  /** Index into EMOJI_GROUPS. */
  g: number;
  /** Lower-case search text: name, subgroup and category. */
  k: string;
}

export function parseEmoji(data: string): Emoji[] {
  const out: Emoji[] = [];
  let g = -1;
  let sub = '';
  for (const line of data.split('\n')) {
    // Headers are '#' or '@' straight before a letter; the keycap emoji "#️⃣" also starts with '#'.
    if (/^#[A-Za-z]/.test(line)) {
      g = EMOJI_GROUPS.findIndex((x) => x.name === line.slice(1));
      sub = '';
    } else if (/^@[A-Za-z]/.test(line)) sub = line.slice(1);
    else if (g >= 0) {
      const sp = line.indexOf(' ');
      if (sp <= 0) continue;
      const n = line.slice(sp + 1);
      out.push({ e: line.slice(0, sp), n, g, k: `${n} ${sub} ${EMOJI_GROUPS[g].name}`.toLowerCase().replace(/[:,.’'“”]/g, '') });
    }
  }
  return out;
}

let loading: Promise<Emoji[]> | null = null;

export function loadEmoji(): Promise<Emoji[]> {
  loading ??= import('./emoji-data.ts').then((m) => parseEmoji(m.EMOJI_DATA));
  // Let a failed chunk load be retried the next time the tab opens.
  loading.catch(() => (loading = null));
  return loading;
}

/** Emoji whose name or keywords contain every word of the query, best matches first. */
export function searchEmoji(list: Emoji[], query: string, limit = 240): Emoji[] {
  const words = query.toLowerCase().replace(/[:,.’'“”]/g, '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const whole = words.join(' ');
  const starts = words.map((w) => new RegExp(`(^|[\\s-])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  const scored: { e: Emoji; s: number }[] = [];
  for (const e of list) {
    if (!words.every((w) => e.k.includes(w))) continue;
    const name = e.n.toLowerCase();
    // Whole name first, then names with a word starting with the query, then keyword hits.
    const s = name === whole ? 0 : starts.every((r) => r.test(name)) ? 1 : 2;
    scored.push({ e, s });
  }
  return scored
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map((x) => x.e);
}

const RECENT_KEY = 'mol.emoji.recent';
const RECENT_MAX = 32;

export function recentEmoji(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 32).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function addRecentEmoji(e: string): string[] {
  const list = [e, ...recentEmoji().filter((x) => x !== e)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked */
  }
  return list;
}
