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

const S = (id: string, name: string, ...codes: string[]) => ({ id, name, codes: [...codes, `:${id}:`] });

/**
 * MOL's pixel smileys (art in packages/web/public/smileys/<id>.png, drawn by
 * scripts/smileys/make_smileys.py). codes[0] is the text form; every smiley
 * also answers to :id:. Typed codes only count at word boundaries.
 */
export const SMILEYS: { id: string; name: string; codes: string[] }[] = [
  S('smile', 'Smile', ':-)', ':)'),
  S('frown', 'Frown', ':-(', ':('),
  S('wink', 'Wink', ';-)', ';)'),
  S('tongue', 'Sticking out tongue', ':-P', ':P', ':p', ':-p'),
  S('surprised', 'Surprised', '=-O', ':-O', ':O', ':o'),
  S('kiss', 'Kiss', ':-*', ':*'),
  S('yell', 'Yell', '>:o', '>:O'),
  S('cool', 'Cool', '8-)', 'B-)'),
  S('money', 'Money mouth', ':-$'),
  S('foot', 'Foot in mouth', ':-!'),
  S('embarrassed', 'Embarrassed', ':-['),
  S('innocent', 'Innocent', 'O:-)', 'O:)'),
  S('undecided', 'Undecided', ':-\\', ':-/'),
  S('cry', 'Crying', ":'("),
  S('sealed', 'Lips are sealed', ':-X', ':-x'),
  S('laugh', 'Laughing', ':-D', ':D'),
  S('lol', 'LOL', 'xD', 'XD', 'X-D'),
  S('angry', 'Angry', ':-@', ':@'),
  S('love', 'In love'),
  S('sick', 'Sick', ':-&'),
  S('sleepy', 'Sleepy', '|-)'),
  S('devil', 'Devil', '>:)', '>:-)'),
  S('angel', 'Angel'),
  S('party', 'Party', '<:o)'),
  S('confused', 'Confused', ':-S', ':S', ':-s'),
  S('nerd', 'Nerd', '8-|'),
  S('smirk', 'Smirk', ':->'),
  S('happy', 'Happy', '^_^', '^-^'),
  S('silly', 'Silly', ';-P', ';P', ';-p', ';p'),
  S('shocked', 'Shocked', 'O_O', 'o_O', 'O_o'),
  S('neutral', 'Straight face', ':-|', ':|'),
  S('meh', 'Meh', '-_-'),
  S('nervous', 'Nervous'),
  S('dizzy', 'Dizzy', '@_@', '%-)'),
  S('dead', 'Dead', 'x_x', 'X_X'),
  S('drool', 'Drooling', '=P~', ':-P~'),
  S('think', 'Thinking', ':-?'),
  S('whistle', 'Whistling'),
  S('rofl', 'Rolling on the floor laughing', '=))'),
  S('sob', 'Sobbing', ":'((", ':(('),
  S('yawn', 'Yawn', '|-O'),
  S('liar', 'Liar'),
  S('cowboy', 'Cowboy', '<):)'),
  S('eyeroll', 'Rolling eyes'),
  S('facepalm', 'Facepalm'),
  S('wave', 'Wave', 'o/', '\\o', '\\o/'),
  S('pirate', 'Pirate'),
  S('hug', 'Hug', '>:D<'),
  S('cat', 'Cat', ':3'),
  S('alien', 'Alien'),
  S('ghost', 'Ghost'),
  S('robot', 'Robot'),
  S('thumbsup', 'Thumbs up', '(y)', '(Y)', ':+1:'),
  S('thumbsdown', 'Thumbs down', '(n)', '(N)', ':-1:'),
  S('heart', 'Heart', '<3'),
  S('brokenheart', 'Broken heart', '</3'),
  S('rose', 'Rose', '@}->--', '@};-'),
  S('star', 'Star'),
  S('coffee', 'Coffee'),
  S('beer', 'Beer'),
  S('cake', 'Cake'),
  S('gift', 'Gift'),
  S('idea', 'Idea'),
  S('music', 'Music'),
  S('sun', 'Sunshine'),
];

export const SMILEY_IDS = SMILEYS.map((s) => s.id);

/**
 * Any well-formed id is accepted, not just the ones this build knows, so an
 * older client can still read messages that use smileys added later.
 */
export const SMILEY_ID_RE = /^[a-z0-9-]{1,32}$/;

const byId = new Map(SMILEYS.map((s) => [s.id, s]));

export const findSmiley = (id: string) => byId.get(id);

/** Text form of a smiley: its first code, or :id: for one this build doesn't know. */
export const smileyText = (id: string) => byId.get(id)?.codes[0] ?? `:${id}:`;

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const href = z
  .string()
  .max(2048)
  .regex(/^(https?:\/\/|mailto:)/i);

export const RunSchema = z
  .object({
    text: z.string().max(8000).optional(),
    smiley: z.string().regex(SMILEY_ID_RE).optional(),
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
    .map((r) => (r.text !== undefined ? r.text : r.smiley ? smileyText(r.smiley) : ''))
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
