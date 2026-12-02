/**
 * Display-time colour fixes for dark mode. Users pick their own IM colours (often dark blue on white);
 * on a dark transcript those are adjusted just enough to meet WCAG AA. What's stored or sent never changes.
 */

export type Theme = 'light' | 'dark';

/** Dark-mode transcript background and default text. Keep in sync with --window-bg and --text in styles/themes.css. */
export const DARK_TEXT_BG = '#1b1c1f';
export const DARK_TEXT = '#e6e6e6';

/** WCAG AA for normal-size text. */
export const AA = 4.5;

type RGB = [number, number, number];

export function parseHex(c: unknown): RGB | null {
  if (typeof c !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

const toHex = (rgb: RGB) => '#' + rgb.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')).join('');

function luminance([r, g, b]: RGB): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG contrast ratio between two hex colours (1 to 21), or null if either isn't a valid colour. */
export function contrastRatio(a: string, b: string): number | null {
  const x = parseHex(a);
  const y = parseHex(b);
  return x && y ? ratio(x, y) : null;
}

function toHsl([r, g, b]: RGB): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h: number, s: number, l: number): RGB {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [ch(h + 1 / 3) * 255, ch(h) * 255, ch(h - 1 / 3) * 255];
}

/**
 * Returns `fg` unchanged if it already has `min` contrast against `bg` (or either colour is invalid).
 * Otherwise keeps its hue and saturation and moves its lightness away from the background (lighter on
 * dark backgrounds, darker on light ones) by the smallest step that reaches `min`.
 */
export function readableOn(fg: string, bg: string, min = AA): string {
  const f = parseHex(fg);
  const b = parseHex(bg);
  if (!f || !b || ratio(f, b) >= min) return fg;
  const lighten = ratio([255, 255, 255], b) >= ratio([0, 0, 0], b);
  const [h, s, l] = toHsl(f);
  let lo = l;
  let hi = lighten ? 1 : 0;
  if (ratio(fromHsl(h, s, hi), b) < min) return toHex(fromHsl(h, s, hi));
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (ratio(fromHsl(h, s, mid), b) >= min) hi = mid;
    else lo = mid;
  }
  // Rounding to whole RGB values can land a hair under the target; nudge until it's really there.
  let out = fromHsl(h, s, hi);
  for (let step = 0.002; ratio(out.map(Math.round) as RGB, b) < min && hi > 0 && hi < 1; ) {
    hi = lighten ? Math.min(1, hi + step) : Math.max(0, hi - step);
    out = fromHsl(h, s, hi);
  }
  return toHex(out);
}

/**
 * Colours to show for one rich-text run. Light mode returns the run's own colours untouched. Dark mode
 * keeps any background the sender chose and makes the text readable on whatever is actually behind it:
 * the run's highlight, the message's background, or the dark transcript.
 */
export function runColors(run: { color?: string; bg?: string }, msgBg: string | undefined, theme: Theme): { color?: string; backgroundColor?: string } {
  const out: { color?: string; backgroundColor?: string } = {};
  if (run.bg) out.backgroundColor = run.bg;
  if (theme === 'light') {
    if (run.color) out.color = run.color;
    return out;
  }
  const bgSet = parseHex(run.bg) ? run.bg : parseHex(msgBg) ? msgBg : undefined;
  // Text with no colour of its own uses the theme's light text, which needs fixing on a light highlight.
  // (black on a light highlight, like light mode shows it).
  const plain = bgSet && (contrastRatio('#000000', bgSet) ?? 0) > (contrastRatio(DARK_TEXT, bgSet) ?? 0) ? '#000000' : DARK_TEXT;
  const fg = run.color ?? (bgSet ? plain : undefined);
  if (fg) out.color = readableOn(fg, bgSet ?? DARK_TEXT_BG);
  return out;
}
