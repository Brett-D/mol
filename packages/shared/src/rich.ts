import { z } from 'zod';

/**
 * Rich text is stored as a small AST instead of HTML so it can be rendered
 * without innerHTML. Each run is either text with formatting or a smiley.
 */
export const FONTS = [
  'Arial',
  'Comic Sans MS',
  'Courier New',
  'Georgia',
  'Impact',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
] as const;

/** Classic size steps 1..7 in pixels. */
export const FONT_SIZES = [0, 10, 12, 14, 16, 20, 26, 36] as const;

export const SMILEYS: { id: string; name: string; codes: string[] }[] = [
  { id: 'smile', name: 'Smile', codes: [':-)', ':)'] },
  { id: 'frown', name: 'Frown', codes: [':-(', ':('] },
  { id: 'wink', name: 'Wink', codes: [';-)', ';)'] },
  { id: 'tongue', name: 'Sticking out tongue', codes: [':-P', ':P', ':p', ':-p'] },
  { id: 'surprised', name: 'Surprised', codes: ['=-O', ':-O', ':O', ':o'] },
  { id: 'kiss', name: 'Kiss', codes: [':-*', ':*'] },
  { id: 'yell', name: 'Yell', codes: ['>:o', '>:O'] },
  { id: 'cool', name: 'Cool', codes: ['8-)', 'B-)'] },
  { id: 'money', name: 'Money mouth', codes: [':-$'] },
  { id: 'foot', name: 'Foot in mouth', codes: [':-!'] },
  { id: 'embarrassed', name: 'Embarrassed', codes: [':-['] },
  { id: 'innocent', name: 'Innocent', codes: ['O:-)'] },
  { id: 'undecided', name: 'Undecided', codes: [':-\\', ':-/'] },
  { id: 'cry', name: 'Crying', codes: [":'("] },
  { id: 'sealed', name: 'Lips are sealed', codes: [':-X', ':-x'] },
  { id: 'laugh', name: 'Laughing', codes: [':-D', ':D'] },
];

export const SMILEY_IDS = SMILEYS.map((s) => s.id);

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const href = z
  .string()
  .max(2048)
  .regex(/^(https?:\/\/|mailto:)/i);

export const RunSchema = z
  .object({
    text: z.string().max(8000).optional(),
    smiley: z.enum(SMILEY_IDS as [string, ...string[]]).optional(),
    b: z.boolean().optional(),
    i: z.boolean().optional(),
    u: z.boolean().optional(),
    font: z.enum(FONTS).optional(),
    size: z.number().int().min(1).max(7).optional(),
    color: color.optional(),
    bg: color.optional(),
    href: href.optional(),
  })
  .refine((r) => (r.text !== undefined) !== (r.smiley !== undefined), 'run needs text xor smiley');

export const RichSchema = z.object({
  runs: z.array(RunSchema).max(500),
  bg: color.optional(),
});

export type Run = z.infer<typeof RunSchema>;
export type Rich = z.infer<typeof RichSchema>;

export function plainToRich(text: string, style: Omit<Run, 'text' | 'smiley'> = {}): Rich {
  return { runs: splitSmileys(text).map((p) => (typeof p === 'string' ? { ...style, text: p } : { smiley: p.smiley })) };
}

export function richToPlain(rich: Rich): string {
  return rich.runs
    .map((r) => (r.text !== undefined ? r.text : (SMILEYS.find((s) => s.id === r.smiley)?.codes[0] ?? '')))
    .join('');
}

const allCodes = SMILEYS.flatMap((s) => s.codes.map((c) => ({ code: c, id: s.id }))).sort(
  (a, b) => b.code.length - a.code.length,
);

/** Splits text into strings and smiley tokens. Codes must be at a word boundary. */
export function splitSmileys(text: string): (string | { smiley: string })[] {
  const out: (string | { smiley: string })[] = [];
  let buf = '';
  let i = 0;
  while (i < text.length) {
    const prev = i === 0 ? ' ' : text[i - 1];
    let hit: { code: string; id: string } | undefined;
    if (/\s/.test(prev)) {
      hit = allCodes.find((c) => {
        if (!text.startsWith(c.code, i)) return false;
        const next = text[i + c.code.length];
        return next === undefined || /[\s.,!?]/.test(next);
      });
    }
    if (hit) {
      if (buf) out.push(buf);
      buf = '';
      out.push({ smiley: hit.id });
      i += hit.code.length;
    } else {
      buf += text[i];
      i++;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** Replaces away-message variables: %n recipient, %d date, %t time. */
export function expandAwayVars(rich: Rich, recipient: string, now = new Date()): Rich {
  const date = now.toLocaleDateString();
  const time = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return {
    ...rich,
    runs: rich.runs.map((r) =>
      r.text === undefined
        ? r
        : // One pass with a callback, so a name like "$&" or "%t" is inserted literally.
          { ...r, text: r.text.replace(/%[ndt]/g, (m) => (m === '%n' ? recipient : m === '%d' ? date : time)) },
    ),
  };
}

export function isEmptyRich(rich: Rich): boolean {
  return !rich.runs.some((r) => r.smiley || (r.text && r.text.trim()));
}
