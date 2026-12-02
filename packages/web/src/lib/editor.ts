import { FONT_SIZES, FONTS, type Rich, type Run, SMILEY_ID_RE, splitSmileys } from '@mol/shared/rich';

type Style = Omit<Run, 'text' | 'smiley'>;

function toHex(color: string): string | undefined {
  const c = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (/^#[0-9a-f]{3}$/.test(c)) return '#' + [...c.slice(1)].map((x) => x + x).join('');
  const m = c.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  if (m) {
    if (m[4] !== undefined && Number(m[4]) === 0) return undefined;
    return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  }
  return undefined;
}

function matchFont(face: string): Run['font'] {
  const first = face.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  return FONTS.find((f) => f.toLowerCase() === first);
}

function sizeFromPx(px: number): number {
  let best = 3;
  for (let i = 1; i < FONT_SIZES.length; i++) if (Math.abs(FONT_SIZES[i] - px) < Math.abs(FONT_SIZES[best] - px)) best = i;
  return best;
}

function styleOf(el: HTMLElement, parent: Style): Style {
  const s: Style = { ...parent };
  const tag = el.tagName;
  if (tag === 'B' || tag === 'STRONG') s.b = true;
  if (tag === 'I' || tag === 'EM') s.i = true;
  if (tag === 'U') s.u = true;
  if (tag === 'FONT') {
    const f = el as HTMLFontElement;
    if (f.color) s.color = toHex(f.color) ?? s.color;
    if (f.face) s.font = matchFont(f.face) ?? s.font;
    if (f.size) {
      const n = Number(f.size);
      if (n >= 1 && n <= 7) s.size = n;
    }
  }
  if (tag === 'A') {
    const href = (el as HTMLAnchorElement).getAttribute('href') ?? '';
    if (/^(https?:\/\/|mailto:)/i.test(href)) s.href = href;
  }
  const st = el.style;
  if (st.fontWeight === 'bold' || Number(st.fontWeight) >= 600) s.b = true;
  if (st.fontStyle === 'italic') s.i = true;
  if (st.textDecoration.includes('underline') || st.textDecorationLine.includes('underline')) s.u = true;
  if (st.color) s.color = toHex(st.color) ?? s.color;
  if (st.backgroundColor) s.bg = toHex(st.backgroundColor) ?? s.bg;
  if (st.fontFamily) s.font = matchFont(st.fontFamily) ?? s.font;
  if (st.fontSize && st.fontSize.endsWith('px')) s.size = sizeFromPx(parseFloat(st.fontSize));
  return s;
}

const same = (a: Style, b: Style) =>
  a.b === b.b && a.i === b.i && a.u === b.u && a.font === b.font && a.size === b.size && a.color === b.color && a.bg === b.bg && a.href === b.href;

function clean(s: Style): Style {
  const out: Style = {};
  for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== false) (out as Record<string, unknown>)[k] = v;
  return out;
}

/** Converts the editor's DOM into the safe rich-text AST. Smiley codes typed as text become smileys. */
export function domToRich(root: HTMLElement, base: Style = {}): Rich {
  const runs: Run[] = [];
  const push = (text: string, style: Style) => {
    if (!text) return;
    for (const part of splitSmileys(text)) {
      if (typeof part === 'string') {
        const last = runs[runs.length - 1];
        if (last && last.text !== undefined && same(last, style)) last.text += part;
        else runs.push({ ...clean(style), text: part });
      } else runs.push({ smiley: part.smiley });
    }
  };
  const walk = (node: Node, style: Style) => {
    if (node.nodeType === Node.TEXT_NODE) {
      push((node.textContent ?? '').replace(/\u00a0/g, ' '), style);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') {
      push('\n', style);
      return;
    }
    if (node.tagName === 'IMG') {
      const id = node.dataset.smiley;
      if (id && SMILEY_ID_RE.test(id)) runs.push({ smiley: id });
      return;
    }
    // A block starts a new line unless nothing came before it or we're already at a line start.
    const block = node.tagName === 'DIV' || node.tagName === 'P';
    if (block && runs.length && !endsWithNewline()) push('\n', style);
    const s = styleOf(node, style);
    for (const child of node.childNodes) walk(child, s);
  };
  const endsWithNewline = () => {
    const last = runs[runs.length - 1];
    return last?.text !== undefined && last.text.endsWith('\n');
  };
  for (const child of root.childNodes) walk(child, base);
  // Trim trailing newlines the browser leaves behind.
  while (runs.length) {
    const last = runs[runs.length - 1];
    if (last.text === undefined) break;
    last.text = last.text.replace(/\n+$/, '');
    if (last.text) break;
    runs.pop();
  }
  return { runs };
}

export function runCss(r: Style): Record<string, string> {
  const css: Record<string, string> = {};
  if (r.b) css.fontWeight = 'bold';
  if (r.i) css.fontStyle = 'italic';
  if (r.u) css.textDecoration = 'underline';
  if (r.font) css.fontFamily = `"${r.font}", sans-serif`;
  if (r.size) css.fontSize = `${FONT_SIZES[r.size]}px`;
  if (r.color) css.color = r.color;
  if (r.bg) css.backgroundColor = r.bg;
  return css;
}
