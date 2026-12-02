// Bachelor Bash art: every texture and sprite is drawn here in code (original pixel art), except the
// Bachelor's face, which is the MOL buddy's photo face.
import { MOB_KINDS, type MobKind, type PerformerKind, POWERUP_LIST, type PowerUp } from '@mol/shared/bash';

export interface Sprite {
  w: number;
  h: number;
  px: Uint32Array;
}

/** Packs a colour for a little-endian Uint32 view of ImageData (ABGR). */
export const rgba = (r: number, g: number, b: number, a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
export function hex(c: string, a = 255): number {
  const n = parseInt(c.slice(1), 16);
  return rgba((n >> 16) & 255, (n >> 8) & 255, n & 255, a);
}
export const R = (c: number) => c & 255;
export const G = (c: number) => (c >> 8) & 255;
export const B = (c: number) => (c >> 16) & 255;
export function mix(a: number, b: number, t: number): number {
  return rgba(R(a) + (R(b) - R(a)) * t, G(a) + (G(b) - G(a)) * t, B(a) + (B(b) - B(a)) * t, 255);
}
export function shade(c: number, f: number): number {
  return rgba(Math.min(255, R(c) * f), Math.min(255, G(c) * f), Math.min(255, B(c) * f), c >>> 24);
}

function noise(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
}

/** A tiny pixel painter. */
export class Pix {
  px: Uint32Array;
  constructor(
    public w: number,
    public h: number,
  ) {
    this.px = new Uint32Array(w * h);
  }
  set(x: number, y: number, c: number): this {
    x |= 0;
    y |= 0;
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c;
    return this;
  }
  get(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y * this.w + x] : 0;
  }
  rect(x: number, y: number, w: number, h: number, c: number): this {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
    return this;
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: number): this {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c);
      }
    return this;
  }
  line(x0: number, y0: number, x1: number, y1: number, c: number, t = 1): this {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i++) this.rect(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), t, t, c);
    return this;
  }
  poly(pts: [number, number][], c: number): this {
    const ys = pts.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[(i + 1) % pts.length];
        if (ay === by) continue;
        const yy = y + 0.5;
        if ((yy >= ay && yy < by) || (yy >= by && yy < ay)) xs.push(ax + ((yy - ay) * (bx - ax)) / (by - ay));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.round(xs[i]); x < Math.round(xs[i + 1]); x++) this.set(x, y, c);
    }
    return this;
  }
  /** Dark outline around everything drawn, for the retro look. */
  outline(c = hex('#1a1020')): this {
    const src = this.px.slice();
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (src[y * this.w + x]) continue;
        const n = (xx: number, yy: number) => xx >= 0 && yy >= 0 && xx < this.w && yy < this.h && src[yy * this.w + xx] !== 0;
        if (n(x - 1, y) || n(x + 1, y) || n(x, y - 1) || n(x, y + 1)) this.px[y * this.w + x] = c;
      }
    return this;
  }
  sprite(): Sprite {
    return { w: this.w, h: this.h, px: this.px };
  }
}

export function flip(s: Sprite): Sprite {
  const px = new Uint32Array(s.px.length);
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) px[y * s.w + x] = s.px[y * s.w + (s.w - 1 - x)];
  return { w: s.w, h: s.h, px };
}

// ---------------------------------------------------------------- wall and floor textures (64x64)

export const TEX = 64;
type TexFn = (p: Pix, r: () => number) => void;

const T = {
  wallpaper: ((p) => {
    // Burgundy damask with gold diamonds.
    p.rect(0, 0, 64, 64, hex('#5a1424'));
    for (let y = 0; y < 64; y += 16)
      for (let x = 0; x < 64; x += 16) {
        const ox = (y / 16) % 2 ? 8 : 0;
        p.poly([[x + ox + 8, y + 2], [x + ox + 13, y + 8], [x + ox + 8, y + 14], [x + ox + 3, y + 8]], hex('#7a2236'));
        p.ellipse(x + ox + 8, y + 8, 2, 2, hex('#c79a3c'));
      }
    p.rect(0, 52, 64, 3, hex('#c79a3c'));
    p.rect(0, 55, 64, 9, hex('#3b0c17'));
  }) as TexFn,
  wood: ((p, r) => {
    for (let x = 0; x < 64; x++) {
      const plank = Math.floor(x / 16);
      for (let y = 0; y < 64; y++) p.set(x, y, mix(hex('#6b3d1f'), hex('#8a5530'), ((plank * 7) % 3) / 3 + Math.sin(y * 0.4 + plank) * 0.1 + r() * 0.1));
      if (x % 16 === 0) p.rect(x, 0, 1, 64, hex('#3a1f0e'));
    }
  }) as TexFn,
  glass: ((p, r) => {
    // Night skyline through a window.
    for (let y = 0; y < 64; y++) p.rect(0, y, 64, 1, mix(hex('#0b0b2e'), hex('#43226b'), y / 64));
    for (let i = 0; i < 20; i++) p.set(r() * 64, r() * 30, hex('#ffffff'));
    let x = 0;
    while (x < 64) {
      const bw = 6 + Math.floor(r() * 9);
      const bh = 18 + Math.floor(r() * 34);
      p.rect(x, 64 - bh, bw - 1, bh, hex('#16162e'));
      for (let wy = 64 - bh + 3; wy < 62; wy += 4) for (let wx = x + 1; wx < x + bw - 2; wx += 2) if (r() < 0.45) p.set(wx, wy, r() < 0.2 ? hex('#ff7ad9') : hex('#ffd76a'));
      x += bw;
    }
    p.rect(0, 0, 64, 2, hex('#9aa4b8'));
    p.rect(0, 0, 2, 64, hex('#9aa4b8'));
    p.rect(31, 0, 2, 64, hex('#9aa4b8'));
  }) as TexFn,
  curtain: ((p) => {
    for (let x = 0; x < 64; x++) {
      const f = 0.65 + 0.35 * Math.sin((x / 64) * Math.PI * 8);
      p.rect(x, 0, 1, 64, shade(hex('#b3122e'), f));
    }
    p.rect(0, 0, 64, 6, hex('#d4a53a'));
    for (let x = 2; x < 64; x += 6) p.rect(x, 6, 2, 3, hex('#d4a53a'));
  }) as TexFn,
  neon: ((p) => {
    p.rect(0, 0, 64, 64, hex('#1a1028'));
    p.line(6, 14, 58, 14, hex('#ff4fd8'), 2);
    p.line(6, 50, 58, 50, hex('#3ff0ff'), 2);
    p.ellipse(32, 32, 10, 10, hex('#ffe14f'));
    p.ellipse(32, 32, 7, 7, hex('#1a1028'));
    p.line(26, 32, 38, 32, hex('#ffe14f'), 2);
  }) as TexFn,
  marble: ((p, r) => {
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) p.set(x, y, mix(hex('#e8e2d8'), hex('#d4cdc2'), r() * 0.5));
    for (let i = 0; i < 4; i++) {
      let x = r() * 64;
      for (let y = 0; y < 64; y++) {
        x += (r() - 0.5) * 3;
        p.set(x, y, hex('#9c9488'));
      }
    }
  }) as TexFn,
  bar: ((p) => {
    T.wood(p, noise(5));
    p.rect(0, 0, 64, 8, hex('#2b1608'));
    p.rect(0, 46, 64, 3, hex('#d9b24a'));
    for (let x = 4; x < 64; x += 12) p.rect(x, 16, 8, 24, hex('#5a2e12'));
  }) as TexFn,
  elevator: ((p) => {
    p.rect(0, 0, 64, 64, hex('#a8863a'));
    p.rect(4, 6, 27, 58, hex('#d4b260'));
    p.rect(33, 6, 27, 58, hex('#d4b260'));
    p.rect(31, 6, 2, 58, hex('#5a4318'));
    p.rect(26, 0, 12, 5, hex('#2a2a2a'));
    p.rect(29, 1, 2, 3, hex('#ff6a3a'));
    for (let y = 12; y < 60; y += 8) {
      p.rect(8, y, 19, 1, hex('#e8cf86'));
      p.rect(37, y, 19, 1, hex('#e8cf86'));
    }
  }) as TexFn,
  hedge: ((p, r) => {
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) p.set(x, y, mix(hex('#1f5a24'), hex('#3c8f34'), r()));
    for (let i = 0; i < 40; i++) p.ellipse(r() * 64, r() * 64, 2, 1.5, hex('#4fae44'));
    for (let i = 0; i < 6; i++) p.set(r() * 64, r() * 64, hex('#ffe9f4'));
  }) as TexFn,
  tiki: ((p) => {
    for (let x = 0; x < 64; x++) {
      const pole = x % 8;
      p.rect(x, 0, 1, 64, pole === 0 ? hex('#5a3d12') : mix(hex('#c99a45'), hex('#a77a2a'), pole / 8));
    }
    for (let y = 10; y < 64; y += 18) p.rect(0, y, 64, 2, hex('#6d4a16'));
  }) as TexFn,
  brick: ((p, r) => {
    p.rect(0, 0, 64, 64, hex('#b8b0a4'));
    for (let y = 0; y < 64; y += 8)
      for (let x = (y / 8) % 2 ? -8 : 0; x < 64; x += 16) p.rect(x + 1, y + 1, 14, 6, mix(hex('#8e3b26'), hex('#a8492f'), r()));
  }) as TexFn,
  djbooth: ((p) => {
    p.rect(0, 0, 64, 64, hex('#141414'));
    for (const [x, y] of [
      [16, 20],
      [48, 20],
      [16, 46],
      [48, 46],
    ]) {
      p.ellipse(x, y, 11, 11, hex('#333'));
      p.ellipse(x, y, 6, 6, hex('#555'));
      p.ellipse(x, y, 2, 2, hex('#888'));
    }
    for (let x = 2; x < 64; x += 4) p.rect(x, 1, 2, 2, x % 8 ? hex('#3ff0ff') : hex('#ff4fd8'));
  }) as TexFn,
  // floors
  carpet: ((p) => {
    // Loud casino carpet.
    p.rect(0, 0, 64, 64, hex('#3a1450'));
    for (let y = 0; y < 64; y += 16)
      for (let x = 0; x < 64; x += 16) {
        p.ellipse(x + 8, y + 8, 6, 6, hex('#b8327a'));
        p.ellipse(x + 8, y + 8, 3, 3, hex('#e8b33a'));
        p.set(x, y, hex('#2fb3c8'));
        p.rect(x + 14, y + 1, 2, 2, hex('#2fb3c8'));
      }
  }) as TexFn,
  deck: ((p, r) => {
    for (let y = 0; y < 64; y++) {
      const plank = Math.floor(y / 8);
      for (let x = 0; x < 64; x++) p.set(x, y, mix(hex('#a0703e'), hex('#b8844c'), ((plank * 5) % 3) / 3 + r() * 0.15));
      if (y % 8 === 0) p.rect(0, y, 64, 1, hex('#6d4420'));
    }
  }) as TexFn,
  water: ((p) => {
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        const w = Math.sin(x * 0.3 + Math.sin(y * 0.2) * 2) + Math.sin(y * 0.25 + Math.sin(x * 0.15) * 2);
        p.set(x, y, mix(hex('#1c7fc4'), hex('#6fd6f5'), Math.max(0, w) * 0.45));
      }
  }) as TexFn,
  stage: ((p) => {
    p.rect(0, 0, 64, 64, hex('#1a1a1f'));
    for (let y = 0; y < 64; y += 16) p.rect(0, y, 64, 1, hex('#2e2e38'));
    p.poly([[32, 18], [36, 28], [46, 28], [38, 35], [41, 46], [32, 39], [23, 46], [26, 35], [18, 28], [28, 28]], hex('#d9b24a'));
  }) as TexFn,
  floorwood: ((p, r) => {
    for (let y = 0; y < 64; y++) {
      const plank = Math.floor(y / 6);
      for (let x = 0; x < 64; x++) p.set(x, y, mix(hex('#7a4a24'), hex('#93603a'), ((plank * 3) % 4) / 4 + r() * 0.1));
      if (y % 6 === 0) p.rect(0, y, 64, 1, hex('#4a2a10'));
    }
  }) as TexFn,
  tile: ((p) => {
    p.rect(0, 0, 64, 64, hex('#eef3f6'));
    for (let i = 0; i < 64; i += 16) {
      p.rect(i, 0, 1, 64, hex('#a9bcc8'));
      p.rect(0, i, 64, 1, hex('#a9bcc8'));
    }
  }) as TexFn,
  ceiling: ((p) => {
    p.rect(0, 0, 64, 64, hex('#2a2030'));
    for (let i = 0; i < 64; i += 32) {
      p.rect(i, 0, 1, 64, hex('#3c3046'));
      p.rect(0, i, 64, 1, hex('#3c3046'));
    }
    p.ellipse(16, 16, 3, 3, hex('#ffe9a8'));
    p.ellipse(48, 48, 3, 3, hex('#ffe9a8'));
  }) as TexFn,
};

function tex(fn: TexFn, seed: number): Uint32Array {
  const p = new Pix(TEX, TEX);
  fn(p, noise(seed));
  // Store column-major for fast vertical wall strips: px[x * TEX + y].
  const out = new Uint32Array(TEX * TEX);
  for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) out[x * TEX + y] = p.px[y * TEX + x];
  return out;
}

function texRow(fn: TexFn, seed: number): Uint32Array {
  const p = new Pix(TEX, TEX);
  fn(p, noise(seed));
  return p.px;
}

/** Wall textures by map wall index (1-based, see WALL_NAMES), column-major. */
export const WALL_TEX: Uint32Array[] = [];
/** Floor textures by FLOOR_NAMES index, row-major. */
export const FLOOR_TEX: Uint32Array[] = [];
export let CEIL_TEX: Uint32Array = new Uint32Array(0);
export let SKY: { w: number; h: number; px: Uint32Array } = { w: 1, h: 1, px: new Uint32Array(1) };

function buildSky(): void {
  const w = 512;
  const h = 128;
  const p = new Pix(w, h);
  const r = noise(99);
  for (let y = 0; y < h; y++) p.rect(0, y, w, 1, mix(hex('#070718'), hex('#5a2a6e'), Math.pow(y / h, 1.6)));
  for (let i = 0; i < 160; i++) p.set(r() * w, r() * h * 0.7, r() < 0.3 ? hex('#ffd6f5') : hex('#ffffff'));
  p.ellipse(410, 26, 9, 9, hex('#fff6d8'));
  let x = 0;
  while (x < w) {
    const bw = 10 + Math.floor(r() * 22);
    const bh = 18 + Math.floor(r() * 60);
    p.rect(x, h - bh, bw - 2, bh, hex('#120d24'));
    if (r() < 0.25) p.rect(x + bw / 2 - 1, h - bh - 8, 2, 8, hex('#120d24'));
    for (let wy = h - bh + 3; wy < h; wy += 4) for (let wx = x + 2; wx < x + bw - 3; wx += 3) if (r() < 0.4) p.set(wx, wy, r() < 0.15 ? hex('#ff7ad9') : hex('#ffcf5a'));
    x += bw;
  }
  // A big original neon sign on one tower.
  p.rect(230, 70, 44, 14, hex('#26103a'));
  p.rect(232, 72, 40, 2, hex('#ff4fd8'));
  p.rect(232, 80, 40, 2, hex('#3ff0ff'));
  SKY = { w, h, px: p.px };
}

// ---------------------------------------------------------------- people

type View = 'front' | 'back' | 'side';
interface Look {
  skin: string;
  hair: string;
  shirt: string;
  pants: string;
  shoes?: string;
  jacket?: string;
  tie?: string;
  hairStyle?: 'short' | 'long' | 'bald' | 'curlers' | 'pomp' | 'bun';
  dress?: string;
  shades?: boolean;
}

/** Draws a 32x48 person. frame 0/1 = walk, arms: pose. */
function person(L: Look, view: View, frame: number, arms: 'down' | 'up' | 'forward' | 'wave' | 'cheer' = 'down', extra?: (p: Pix) => void): Pix {
  const p = new Pix(32, 48);
  const skin = hex(L.skin);
  const hair = hex(L.hair);
  const shirt = hex(L.shirt);
  const jacket = L.jacket ? hex(L.jacket) : shirt;
  const pants = hex(L.pants);
  const shoes = hex(L.shoes ?? '#2a1a12');
  const step = frame ? 2 : 0;
  // legs / dress
  if (L.dress) {
    p.poly([[10, 26], [22, 26], [26, 46], [6, 46]], hex(L.dress));
    for (let i = 0; i < 14; i++) p.set(8 + ((i * 7) % 16), 28 + ((i * 5) % 17), hex('#ffffff'));
    p.rect(9, 46, 5, 2, shoes);
    p.rect(18, 46, 5, 2, shoes);
  } else if (view === 'side') {
    p.rect(13 - step, 31, 5, 13, pants);
    p.rect(15 + step, 31, 5, 13, shade(pants, 0.8));
    p.rect(12 - step, 44, 7, 3, shoes);
    p.rect(15 + step, 44, 7, 3, shoes);
  } else {
    p.rect(11, 31, 4, 13 - step, pants);
    p.rect(17, 31, 4, 13 - (2 - step), pants);
    p.rect(10, 44 - step, 6, 3, shoes);
    p.rect(16, 44 - (2 - step), 6, 3, shoes);
  }
  // torso
  const tw = view === 'side' ? [12, 9] : [10, 12];
  p.rect(tw[0], 16, tw[1], 15, jacket);
  if (L.jacket && view === 'front') {
    p.poly([[14, 16], [18, 16], [17, 28], [15, 28]], shirt);
    if (L.tie) p.rect(15, 17, 2, 7, hex(L.tie));
  }
  // arms
  const arm = (x: number, up: boolean, fwd: boolean, swing: number) => {
    if (up) p.rect(x, 6, 3, 11, jacket).rect(x, 4, 3, 3, skin);
    else if (fwd) p.rect(x, 18, 3, 4, jacket).rect(x, 21, 3, 3, skin);
    else p.rect(x, 17 + swing, 3, 11, jacket).rect(x, 27 + swing, 3, 3, skin);
  };
  if (view === 'side') arm(15, arms === 'up' || arms === 'cheer', arms === 'forward', frame ? 1 : -1);
  else {
    arm(7, arms === 'up' || arms === 'cheer' || arms === 'wave', false, frame ? 1 : 0);
    arm(22, arms === 'up' || (arms === 'cheer' && frame === 0), arms === 'forward', frame ? 0 : 1);
  }
  // head
  p.rect(14, 14, 4, 3, skin);
  p.ellipse(16, 9, 5, 6, skin);
  const style = L.hairStyle ?? 'short';
  if (view === 'back') {
    if (style !== 'bald') p.ellipse(16, 8, 5.5, 6, hair);
    if (style === 'long') p.rect(11, 9, 11, 9, hair);
  } else {
    if (style === 'short') p.rect(11, 2, 11, 4, hair).rect(11, 5, 2, 3, hair);
    if (style === 'long') p.rect(11, 2, 11, 4, hair).rect(10, 4, 3, 12, hair).rect(20, 4, 3, 12, hair);
    if (style === 'pomp') p.ellipse(17, 3, 7, 3, hair).rect(10, 3, 3, 7, hair).rect(20, 3, 3, 7, hair);
    if (style === 'curlers') {
      p.rect(11, 2, 11, 4, hair);
      for (let x = 11; x < 22; x += 3) p.rect(x, 1, 2, 2, hex('#ff8fcf'));
    }
    if (style === 'bun') p.rect(11, 2, 11, 4, hair).ellipse(16, 1, 3, 2, hair);
    if (view === 'front') {
      if (L.shades) p.rect(12, 8, 9, 2, hex('#111')).set(16, 8, hex('#d9b24a'));
      else p.set(14, 9, hex('#1a1020')).set(18, 9, hex('#1a1020'));
      p.rect(15, 12, 3, 1, hex('#a0453a'));
    } else p.set(20, 9, hex('#1a1020')).set(21, 10, skin);
  }
  extra?.(p);
  return p;
}

// ---------------------------------------------------------------- players

export const FFA_COLORS = ['#e8433a', '#3a7be8', '#f5c400', '#2fbf71', '#b35ae8', '#ff8a2a', '#2fd1d1', '#ff5fb8', '#8fcf2a', '#e8e8e8'];
export const TEAM_COLORS = ['#f4f4f4', '#7a1f3d'];

export interface PlayerSprites {
  front: Sprite[];
  back: Sprite[];
  side: Sprite[];
  sideL: Sprite[];
  fire: Sprite;
  dance: Sprite[];
  down: Sprite;
  soaked: Sprite;
}

const playerCache = new Map<string, PlayerSprites>();
const HAIR = ['#3a2412', '#d9b24a', '#1a1a1a', '#8a3a1a', '#6b4a2a'];
const SKIN = ['#f0c090', '#c98b5a', '#8a5a3a', '#f5d0b0', '#a86a40'];

export function playerSprites(color: string, team: number, seed: number): PlayerSprites {
  const key = `${color}:${team}:${seed % 25}`;
  const hit = playerCache.get(key);
  if (hit) return hit;
  const L: Look =
    team === 0
      ? { skin: SKIN[seed % 5], hair: HAIR[(seed >> 2) % 5], shirt: '#ffffff', jacket: '#1d1d24', tie: '#111', pants: '#1d1d24' }
      : team === 1
        ? { skin: SKIN[seed % 5], hair: HAIR[(seed >> 2) % 5], shirt: '#f0d0d8', jacket: '#7a1f3d', tie: '#d9b24a', pants: '#2a2a33' }
        : { skin: SKIN[seed % 5], hair: HAIR[(seed >> 2) % 5], shirt: color, pants: '#2f3a5a' };
  const o = (p: Pix) => p.outline().sprite();
  const side = [o(person(L, 'side', 0)), o(person(L, 'side', 1))];
  const sp: PlayerSprites = {
    front: [o(person(L, 'front', 0)), o(person(L, 'front', 1))],
    back: [o(person(L, 'back', 0)), o(person(L, 'back', 1))],
    side,
    sideL: side.map(flip),
    fire: o(person(L, 'front', 0, 'forward', (p) => p.rect(21, 20, 6, 3, hex(color)).rect(26, 19, 2, 2, hex('#6fd6f5')))),
    dance: [o(person(L, 'front', 0, 'cheer')), o(person(L, 'front', 1, 'wave'))],
    down: o(sitting(L)),
    soaked: o(puddle(L)),
  };
  playerCache.set(key, sp);
  return sp;
}

function sitting(L: Look): Pix {
  const p = new Pix(32, 48);
  p.rect(9, 40, 14, 6, hex(L.pants));
  p.rect(10, 28, 12, 12, hex(L.jacket ?? L.shirt));
  p.ellipse(16, 22, 5, 6, hex(L.skin));
  p.rect(11, 16, 11, 3, hex(L.hair));
  p.rect(13, 22, 2, 1, hex('#1a1020')).rect(17, 22, 2, 1, hex('#1a1020'));
  // Spinning stars over the head.
  p.set(9, 13, hex('#ffe14f')).set(23, 12, hex('#ffe14f')).set(16, 10, hex('#ffe14f'));
  return p;
}

function puddle(L: Look): Pix {
  const p = new Pix(32, 48);
  p.ellipse(16, 44, 14, 3, hex('#5fb8e8'));
  p.ellipse(16, 42, 9, 3, hex(L.jacket ?? L.shirt));
  p.ellipse(10, 40, 4, 3, hex(L.skin));
  p.set(9, 40, hex('#1a1020')).set(11, 40, hex('#1a1020'));
  for (let i = 0; i < 5; i++) p.set(6 + i * 5, 36 - (i % 2) * 3, hex('#9fe0ff'));
  return p;
}

// ---------------------------------------------------------------- mobs

const MOB_LOOK: Record<MobKind, Look> = {
  pooper: { skin: '#e9c8a8', hair: '#555', shirt: '#cfcfcf', jacket: '#5d6470', tie: '#333', pants: '#4a4f58' },
  neighbour: { skin: '#f0c8a0', hair: '#8a7a6a', shirt: '#ffb3d1', pants: '#ffb3d1', hairStyle: 'curlers', shoes: '#ff8fcf' },
  paparazzi: { skin: '#d9a878', hair: '#222', shirt: '#6b7a4a', jacket: '#7d8a5a', pants: '#3a3a3a' },
  bouncer: { skin: '#8a5a3a', hair: '#111', shirt: '#111', pants: '#111', hairStyle: 'bald', shades: true },
  singer: { skin: '#f0c090', hair: '#e8b33a', shirt: '#2a2a2a', jacket: '#d43ab0', pants: '#1a1a1a', hairStyle: 'pomp' },
  planner: { skin: '#f5d0b0', hair: '#3a2412', shirt: '#fff', jacket: '#7a3ad4', pants: '#4a2280', hairStyle: 'bun' },
  manager: { skin: '#e9c8a8', hair: '#999', shirt: '#fff', jacket: '#24304a', tie: '#c8102e', pants: '#24304a' },
  mother: { skin: '#f0c8a8', hair: '#c9c9c9', shirt: '#9ad4c8', dress: '#5fb3a3', pants: '#5fb3a3', hairStyle: 'bun' },
};

function mobExtra(kind: MobKind): (p: Pix) => void {
  switch (kind) {
    case 'pooper':
      return (p) => {
        p.rect(4, 20, 6, 8, hex('#a8743a')).rect(5, 21, 4, 6, hex('#fff'));
        p.rect(13, 12, 7, 1, hex('#5a2020'));
      };
    case 'neighbour':
      return (p) => p.rect(10, 22, 12, 2, hex('#ff8fcf')).ellipse(16, 0, 0, 0, 0);
    case 'paparazzi':
      return (p) => p.rect(19, 18, 8, 6, hex('#222')).ellipse(23, 21, 2, 2, hex('#6fd6f5')).rect(20, 16, 3, 2, hex('#ddd'));
    case 'bouncer':
      return (p) => p.rect(10, 20, 12, 3, hex('#ffe14f'));
    case 'singer':
      return (p) => {
        p.rect(23, 14, 2, 8, hex('#888')).ellipse(24, 13, 2, 2, hex('#333'));
        p.set(27, 6, hex('#3ff0ff')).set(28, 4, hex('#3ff0ff')).set(29, 5, hex('#ff4fd8'));
      };
    case 'planner':
      return (p) => {
        p.rect(10, 4, 1, 7, hex('#222')).rect(9, 10, 3, 2, hex('#222'));
        p.rect(3, 19, 7, 9, hex('#a8743a')).rect(4, 20, 5, 7, hex('#fff'));
      };
    case 'manager':
      return (p) => p.rect(19, 19, 4, 2, hex('#d9b24a'));
    case 'mother':
      return (p) => {
        p.ellipse(16, 3, 10, 2, hex('#c8102e')).ellipse(16, 1, 5, 3, hex('#c8102e'));
        p.set(13, 17, hex('#fff')).set(15, 18, hex('#fff')).set(17, 18, hex('#fff')).set(19, 17, hex('#fff'));
      };
  }
}

export interface MobSprites {
  walk: Sprite[];
  back: Sprite[];
  attack: Sprite;
  dance: Sprite[];
}
let MOB_SPRITES: Record<MobKind, MobSprites> | null = null;
export function mobSprites(kind: MobKind): MobSprites {
  if (!MOB_SPRITES) {
    MOB_SPRITES = {} as Record<MobKind, MobSprites>;
    for (const k of MOB_KINDS) {
      const L = MOB_LOOK[k];
      const ex = mobExtra(k);
      const o = (p: Pix) => p.outline().sprite();
      MOB_SPRITES[k] = {
        walk: [o(person(L, 'front', 0, 'down', ex)), o(person(L, 'front', 1, 'down', ex))],
        back: [o(person(L, 'back', 0)), o(person(L, 'back', 1))],
        attack: o(person(L, 'front', 0, 'forward', ex)),
        dance: [o(person(L, 'front', 0, 'cheer', ex)), o(person(L, 'front', 1, 'up', ex))],
      };
    }
  }
  return MOB_SPRITES[kind];
}

// ---------------------------------------------------------------- performers (fully clothed show acts)

export interface PerformerSprites {
  idle: Sprite;
  dance: Sprite[];
}
let PERF: Record<PerformerKind, PerformerSprites> | null = null;

function performer(kind: PerformerKind, pose: 0 | 1 | 2): Pix {
  const arms = pose === 0 ? 'down' : pose === 1 ? 'cheer' : 'wave';
  const frame = pose === 2 ? 1 : 0;
  if (kind === 'showgirl')
    return person({ skin: '#e8b890', hair: '#2a1a12', shirt: '#c8a2ff', dress: '#8e3ad4', pants: '#8e3ad4', hairStyle: 'long', shoes: '#d9b24a' }, 'front', frame, arms, (p) => {
      // Feather headdress and sequin sparkle.
      for (let i = 0; i < 5; i++) p.line(16, 3, 8 + i * 4, -4, i % 2 ? hex('#ff7ad9') : hex('#fff2a8'), 1);
      p.rect(11, 2, 11, 2, hex('#d9b24a'));
      p.rect(10, 16, 12, 10, hex('#8e3ad4'));
      for (let i = 0; i < 8; i++) p.set(11 + ((i * 5) % 11), 17 + ((i * 3) % 9), hex('#ffffff'));
    });
  if (kind === 'revue')
    return person({ skin: '#c98b5a', hair: '#111', shirt: '#fff', jacket: '#111', tie: '#c8102e', pants: '#111' }, 'front', frame, arms, (p) => {
      p.rect(11, -1, 11, 2, hex('#111')).rect(13, -6, 7, 6, hex('#111')).rect(13, -2, 7, 1, hex('#c8102e'));
      p.line(25, 30, 28, 46, hex('#d9b24a'), 1);
    });
  if (kind === 'king')
    return person({ skin: '#f0c090', hair: '#111', shirt: '#fff', jacket: '#f4f4f4', pants: '#f4f4f4', hairStyle: 'pomp', shades: true, shoes: '#f4f4f4' }, 'front', frame, arms, (p) => {
      p.rect(10, 14, 3, 4, hex('#f4f4f4')).rect(19, 14, 3, 4, hex('#f4f4f4'));
      for (let y = 18; y < 44; y += 3) p.set(11, y, hex('#d9b24a')).set(20, y, hex('#d9b24a'));
      p.rect(14, 29, 4, 2, hex('#d9b24a'));
      p.rect(5, 16, 2, 22, hex('#c8102e')).rect(25, 16, 2, 22, hex('#c8102e'));
    });
  // Lucky the Dice: a big friendly die.
  const p = new Pix(32, 48);
  const step = frame ? 2 : 0;
  p.rect(10, 36, 4, 9 - step, hex('#111')).rect(18, 36, 4, 9 - (2 - step), hex('#111'));
  p.rect(8, 44 - step, 7, 3, hex('#c8102e')).rect(17, 44 - (2 - step), 7, 3, hex('#c8102e'));
  const up = pose !== 0;
  p.rect(2, up ? 6 : 18, 4, 12, hex('#fff')).rect(26, up && pose === 1 ? 6 : 18, 4, 12, hex('#fff'));
  p.rect(5, 8, 22, 28, hex('#fafafa'));
  p.rect(5, 8, 22, 2, hex('#ddd'));
  for (const [x, y] of [
    [10, 13],
    [22, 13],
    [16, 22],
    [10, 31],
    [22, 31],
  ])
    p.ellipse(x, y, 2, 2, hex('#c8102e'));
  p.set(13, 22, hex('#111')).set(19, 22, hex('#111'));
  return p;
}

export function performerSprites(kind: PerformerKind): PerformerSprites {
  if (!PERF) {
    PERF = {} as Record<PerformerKind, PerformerSprites>;
    for (const k of ['showgirl', 'revue', 'king', 'mascot'] as PerformerKind[]) {
      PERF[k] = { idle: performer(k, 0).outline().sprite(), dance: [performer(k, 1).outline().sprite(), performer(k, 2).outline().sprite()] };
    }
  }
  return PERF[kind];
}

// ---------------------------------------------------------------- the Bachelor

export interface BachelorSprites {
  normal: Sprite;
  hit: Sprite;
  cheer: Sprite;
}
let BACH: BachelorSprites | null = null;
let faceImg: ImageData | null = null;

function bachelor(mode: 'normal' | 'hit' | 'cheer'): Sprite {
  const W = 40;
  const H = 64;
  const p = new Pix(W, H);
  // Throne.
  p.rect(4, 14, 32, 40, hex('#b8860b'));
  p.rect(7, 17, 26, 30, hex('#9c1b30'));
  p.rect(2, 36, 6, 22, hex('#d9b24a')).rect(32, 36, 6, 22, hex('#d9b24a'));
  p.ellipse(20, 12, 7, 4, hex('#d9b24a'));
  for (let i = 0; i < 3; i++) p.set(15 + i * 5, 9, hex('#c8102e'));
  // Body: tux with a sash.
  p.rect(12, 34, 16, 14, hex('#1d1d24'));
  p.poly([[18, 34], [22, 34], [21, 44], [19, 44]], hex('#ffffff'));
  p.rect(19, 35, 2, 2, hex('#111'));
  p.line(13, 34, 27, 47, hex('#e8336d'), 2);
  for (let i = 0; i < 6; i++) p.set(15 + i * 2, 37 + i * 2, hex('#ffffff'));
  p.rect(12, 48, 7, 8, hex('#1d1d24')).rect(21, 48, 7, 8, hex('#1d1d24'));
  p.rect(11, 56, 8, 3, hex('#111')).rect(21, 56, 8, 3, hex('#111'));
  const armsUp = mode === 'cheer';
  p.rect(8, armsUp ? 22 : 36, 4, 12, hex('#1d1d24')).rect(28, armsUp ? 22 : 36, 4, 12, hex('#1d1d24'));
  p.rect(8, armsUp ? 20 : 47, 4, 3, hex('#f0c090')).rect(28, armsUp ? 20 : 47, 4, 3, hex('#f0c090'));
  // Big photo head (bobblehead style).
  const hx = 8;
  const hy = 2;
  const hw = 24;
  const hh = 32;
  if (faceImg) {
    for (let y = 0; y < hh; y++)
      for (let x = 0; x < hw; x++) {
        const sx = Math.floor((x / hw) * faceImg.width);
        const sy = Math.floor((y / hh) * faceImg.height);
        const i = (sy * faceImg.width + sx) * 4;
        const a = faceImg.data[i + 3];
        if (a > 100) p.set(hx + x, hy + y, rgba(faceImg.data[i], faceImg.data[i + 1], faceImg.data[i + 2]));
      }
  } else {
    p.ellipse(20, 18, 11, 15, hex('#f0c090'));
    p.rect(10, 4, 20, 6, hex('#5a3a1a'));
    p.rect(15, 15, 2, 3, hex('#222')).rect(24, 15, 2, 3, hex('#222'));
    p.ellipse(20, 26, 3, 2, hex('#a0453a'));
  }
  if (mode === 'hit') {
    // Sweat drops and a "!".
    p.rect(2, 4, 3, 10, hex('#ff3a3a')).rect(2, 16, 3, 3, hex('#ff3a3a'));
    p.ellipse(34, 10, 1.5, 2.5, hex('#8fd8ff')).ellipse(36, 18, 1.5, 2.5, hex('#8fd8ff'));
  }
  if (mode === 'cheer') for (let i = 0; i < 14; i++) p.rect((i * 11) % 38, (i * 7) % 14, 2, 2, hex(FFA_COLORS[i % FFA_COLORS.length]));
  return p.outline().sprite();
}

export function bachelorSprites(): BachelorSprites {
  BACH ??= { normal: bachelor('normal'), hit: bachelor('hit'), cheer: bachelor('cheer') };
  return BACH;
}

export const FACE_URL = '/bash/bachelor-face.png';
/** Loads the Bachelor's face (once) and rebuilds his sprites with it. */
export function loadFace(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') return resolve();
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        faceImg = ctx.getImageData(0, 0, img.width, img.height);
        BACH = null;
      } catch {
        /* fall back to the drawn face */
      }
      resolve();
    };
    img.onerror = () => resolve();
    img.src = FACE_URL;
  });
}

// ---------------------------------------------------------------- items

function item(draw: (p: Pix) => void, size = 16): Sprite {
  const p = new Pix(size, size);
  draw(p);
  return p.outline().sprite();
}

export const ITEMS: Record<string, Sprite> = {};
export const POWER_ICONS: Record<PowerUp, Sprite> = {} as Record<PowerUp, Sprite>;
export const DECOR: Record<string, Sprite> = {};
export const PROJ: Sprite[] = [];
export const PARTY_PALETTE = FFA_COLORS.map((c) => hex(c));

function buildItems(): void {
  ITEMS.beer = item((p) => {
    p.rect(3, 4, 8, 11, hex('#e8a82a')).rect(3, 2, 8, 3, hex('#ffffff')).rect(11, 6, 3, 6, hex('#d4d4d4'));
    p.rect(4, 6, 1, 8, hex('#ffd76a'));
  });
  ITEMS.bomb = item((p) => {
    p.rect(4, 5, 8, 10, hex('#d9e8f0')).rect(5, 8, 6, 6, hex('#e8261c'));
    p.poly([[9, 1], [6, 7], [8, 7], [6, 12], [11, 5], [9, 5]], hex('#ffe14f'));
  });
  ITEMS.whiskey = item((p) => {
    p.rect(3, 6, 10, 9, hex('#d9e8f0')).rect(4, 9, 8, 5, hex('#b8641a')).rect(5, 8, 3, 3, hex('#ffffff'));
  });
  ITEMS.tequila = item((p) => {
    p.rect(5, 5, 6, 10, hex('#d9e8f0')).rect(6, 8, 4, 6, hex('#f0e6a0'));
    p.ellipse(12, 5, 3, 3, hex('#6fcf3a')).ellipse(12, 5, 1.5, 1.5, hex('#d8f5a0'));
    p.rect(5, 4, 6, 1, hex('#ffffff'));
  });
  ITEMS.water = item((p) => {
    p.rect(5, 3, 6, 12, hex('#8fd8ff')).rect(6, 1, 4, 2, hex('#2a6ae8')).rect(5, 7, 6, 3, hex('#2a6ae8'));
  });
  ITEMS.pizza = item((p) => {
    p.poly([[1, 3], [15, 3], [8, 15]], hex('#f5c400'));
    p.rect(1, 2, 14, 2, hex('#c98b3a'));
    p.ellipse(6, 6, 1.5, 1.5, hex('#c8102e')).ellipse(10, 7, 1.5, 1.5, hex('#c8102e')).ellipse(8, 10, 1.2, 1.2, hex('#c8102e'));
  });
  ITEMS.cash = item((p) => {
    for (let i = 0; i < 3; i++) p.rect(2, 9 - i * 2, 12, 5, hex(i % 2 ? '#3fae5a' : '#2f8f48'));
    p.rect(6, 4, 4, 5, hex('#d9f0c0')).rect(7, 5, 2, 3, hex('#2f8f48'));
  });
  ITEMS.w1 = item((p) => {
    p.rect(1, 6, 14, 6, hex('#e8336d'));
    for (let x = 2; x < 15; x += 4) p.rect(x, 6, 2, 6, hex('#ffe14f'));
    p.rect(13, 5, 2, 8, hex('#d9b24a'));
  });
  ITEMS.w2 = item((p) => {
    p.rect(2, 5, 5, 10, hex('#c9a227')).rect(9, 5, 5, 10, hex('#c9a227'));
    p.rect(2, 4, 5, 1, hex('#ccc')).rect(9, 4, 5, 1, hex('#ccc'));
    p.rect(2, 8, 5, 3, hex('#fff')).rect(9, 8, 5, 3, hex('#fff'));
  });
  ITEMS.w3 = item((p) => {
    p.rect(2, 5, 11, 4, hex('#ff8a2a')).rect(4, 9, 4, 5, hex('#ff8a2a')).rect(12, 6, 3, 2, hex('#3a7be8'));
  });
  ITEMS.w4 = item((p) => {
    p.rect(1, 7, 14, 4, hex('#2fbf71')).ellipse(6, 5, 4, 3, hex('#ffe14f')).rect(4, 11, 3, 4, hex('#2fbf71')).rect(14, 8, 2, 2, hex('#3a7be8'));
  });
  ITEMS.grenade = item((p) => {
    p.rect(5, 3, 6, 10, hex('#c9a227')).rect(5, 2, 6, 1, hex('#ccc')).rect(5, 6, 6, 3, hex('#fff')).rect(7, 7, 2, 1, hex('#c8102e'));
  }, 16);
  ITEMS.bill = item((p) => p.rect(3, 6, 10, 5, hex('#3fae5a')).rect(7, 7, 2, 3, hex('#d9f0c0')), 16);
  ITEMS.chart = item((p) => p.rect(3, 2, 10, 12, hex('#a8743a')).rect(4, 4, 8, 9, hex('#fff')).rect(5, 6, 6, 1, hex('#888')).rect(5, 9, 6, 1, hex('#888')), 16);
  PROJ.push(ITEMS.grenade, ITEMS.bill, ITEMS.chart);
  const glow = (draw: (p: Pix) => void, ring: string): Sprite => {
    const p = new Pix(20, 20);
    p.ellipse(10, 10, 9.5, 9.5, hex(ring));
    p.ellipse(10, 10, 8, 8, hex('#1a1028'));
    draw(p);
    return p.outline().sprite();
  };
  const ICONS: Record<PowerUp, Sprite> = {
    lastcall: glow((p) => p.poly([[10, 3], [15, 13], [5, 13]], hex('#d9b24a')).rect(9, 14, 2, 2, hex('#d9b24a')), '#ffe14f'),
    keg: glow((p) => p.rect(5, 5, 10, 11, hex('#a8743a')).rect(5, 7, 10, 1, hex('#ccc')).rect(5, 13, 10, 1, hex('#ccc')).rect(9, 9, 2, 3, hex('#ccc')), '#ff8a2a'),
    double: glow((p) => p.rect(5, 6, 4, 8, hex('#3fae5a')).rect(11, 6, 4, 8, hex('#3fae5a')).rect(6, 9, 2, 2, hex('#d9f0c0')).rect(12, 9, 2, 2, hex('#d9f0c0')), '#3fae5a'),
    happy: glow((p) => p.ellipse(10, 10, 5, 5, hex('#fff')).rect(10, 6, 1, 4, hex('#111')).rect(10, 10, 3, 1, hex('#111')), '#ff4fd8'),
    disco: glow((p) => {
      p.ellipse(10, 10, 5, 5, hex('#c0c8d8'));
      for (let i = 0; i < 6; i++) p.set(7 + (i % 3) * 3, 8 + Math.floor(i / 3) * 3, hex('#ffffff'));
    }, '#3ff0ff'),
    speech: glow((p) => p.rect(5, 5, 10, 7, hex('#fff')).poly([[7, 12], [10, 12], [7, 15]], hex('#fff')).rect(7, 7, 6, 1, hex('#888')).rect(7, 9, 4, 1, hex('#888')), '#e8336d'),
    freeround: glow((p) => p.rect(4, 13, 12, 2, hex('#ccc')).rect(5, 8, 3, 5, hex('#f0e6a0')).rect(9, 8, 3, 5, hex('#e8261c')).rect(13, 8, 3, 5, hex('#b8641a')), '#ffe14f'),
    djbooth: glow((p) => p.rect(6, 4, 8, 12, hex('#222')).ellipse(10, 8, 2.5, 2.5, hex('#666')).ellipse(10, 13, 2, 2, hex('#666')), '#b35ae8'),
    partybus: glow((p) => p.rect(3, 6, 14, 8, hex('#ff4fd8')).rect(4, 7, 3, 3, hex('#8fd8ff')).rect(8, 7, 3, 3, hex('#8fd8ff')).rect(12, 7, 3, 3, hex('#8fd8ff')).ellipse(6, 15, 1.5, 1.5, hex('#111')).ellipse(14, 15, 1.5, 1.5, hex('#111')), '#ff4fd8'),
  };
  for (const k of POWERUP_LIST) POWER_ICONS[k] = ICONS[k];
  ITEMS.pu = POWER_ICONS.happy;
  DECOR.palm = (() => {
    const p = new Pix(32, 48);
    p.rect(14, 18, 4, 26, hex('#8a5a2a'));
    for (let y = 20; y < 44; y += 3) p.rect(14, y, 4, 1, hex('#6a3a12'));
    p.rect(10, 42, 12, 6, hex('#c8642a'));
    for (const [dx, dy] of [
      [-12, 4],
      [12, 4],
      [-9, -4],
      [9, -4],
      [0, -8],
    ])
      p.line(16, 18, 16 + dx, 18 + dy, hex('#2f9f3a'), 2);
    return p.outline().sprite();
  })();
  DECOR.flamingo = (() => {
    const p = new Pix(24, 16);
    p.ellipse(12, 11, 9, 4, hex('#ff7ab0'));
    p.ellipse(12, 11, 5, 2, hex('#6fd6f5'));
    p.rect(18, 2, 2, 8, hex('#ff7ab0')).ellipse(19, 2, 2, 2, hex('#ff7ab0')).rect(21, 2, 2, 1, hex('#222'));
    return p.outline().sprite();
  })();
  DECOR.lounger = (() => {
    const p = new Pix(32, 16);
    p.rect(2, 8, 24, 3, hex('#ffffff'));
    for (let x = 3; x < 26; x += 4) p.rect(x, 8, 2, 3, hex('#3a7be8'));
    p.line(24, 8, 30, 1, hex('#ffffff'), 2);
    p.rect(3, 11, 2, 5, hex('#999')).rect(23, 11, 2, 5, hex('#999'));
    return p.outline().sprite();
  })();
  DECOR.throne = { w: 1, h: 1, px: new Uint32Array(1) };
  DECOR.speaker = (() => {
    const p = new Pix(24, 40);
    p.rect(2, 2, 20, 36, hex('#151515'));
    p.ellipse(12, 12, 7, 7, hex('#3a3a3a')).ellipse(12, 12, 3, 3, hex('#777'));
    p.ellipse(12, 28, 7, 7, hex('#3a3a3a')).ellipse(12, 28, 3, 3, hex('#777'));
    p.rect(4, 3, 16, 2, hex('#b35ae8'));
    return p.outline().sprite();
  })();
  DECOR.disco = (() => {
    const p = new Pix(20, 24);
    p.rect(9, 0, 2, 4, hex('#888'));
    p.ellipse(10, 13, 9, 9, hex('#b8c0d0'));
    for (let y = 5; y < 22; y += 3) for (let x = 2; x < 19; x += 3) if (p.get(x, y)) p.rect(x, y, 2, 2, (x + y) % 2 ? hex('#ffffff') : hex('#8fd8ff'));
    return p.outline().sprite();
  })();
}

// ---------------------------------------------------------------- first-person weapons (80x56)

export const VIEW: Sprite[] = [];
export const VIEW_FIRE: Sprite[] = [];

function hand(p: Pix, x: number, y: number): void {
  p.rect(x, y, 14, 12, hex('#f0c090')).rect(x, y + 12, 14, 20, hex('#1d1d24')).rect(x + 2, y + 12, 10, 2, hex('#ffffff'));
}

function buildViews(): void {
  const mk = (draw: (p: Pix, firing: boolean) => void) => {
    const a = new Pix(80, 56);
    draw(a, false);
    const b = new Pix(80, 56);
    draw(b, true);
    VIEW.push(a.outline().sprite());
    VIEW_FIRE.push(b.outline().sprite());
  };
  // Champagne-cork popper: a stubby bottle-shaped launcher with gold foil.
  mk((p, f) => {
    p.poly([[30, 56], [50, 56], [48, 22], [32, 22]], hex('#1f6b3a'));
    p.rect(35, 10, 10, 14, hex('#1f6b3a'));
    p.rect(34, 6, 12, 8, hex('#d9b24a'));
    p.rect(36, 30, 8, 10, hex('#f4f0e0'));
    p.rect(38, 33, 4, 4, hex('#c8102e'));
    if (!f) p.rect(37, 1, 6, 6, hex('#c9a06a'));
    else {
      for (let i = 0; i < 10; i++) p.ellipse(40 + Math.sin(i * 2) * 10, 4 + (i % 3) * 2, 2, 2, hex('#fff6c8'));
      p.ellipse(40, 2, 6, 3, hex('#ffffff'));
    }
    hand(p, 44, 40);
  });
  // Confetti cannon: a striped party tube.
  mk((p, f) => {
    p.poly([[28, 56], [52, 56], [48, 14], [32, 14]], hex('#e8336d'));
    for (let y = 18; y < 56; y += 8) p.rect(31, y, 19, 3, hex('#ffe14f'));
    p.ellipse(40, 14, 9, 3, hex('#7a1238'));
    if (f) for (let i = 0; i < 26; i++) p.rect(20 + ((i * 13) % 40), ((i * 7) % 14), 2, 2, PARTY_PALETTE[i % PARTY_PALETTE.length]);
    hand(p, 46, 40);
  });
  // Beer grenade: a can in hand, ready to lob.
  mk((p, f) => {
    if (!f) {
      p.rect(46, 18, 14, 22, hex('#c9a227')).rect(46, 16, 14, 3, hex('#cccccc')).rect(46, 24, 14, 8, hex('#ffffff')).rect(50, 26, 6, 3, hex('#c8102e'));
      hand(p, 44, 34);
    } else hand(p, 54, 44);
  });
  // Water pistol.
  mk((p, f) => {
    p.rect(30, 22, 26, 10, hex('#ff8a2a')).rect(26, 24, 6, 5, hex('#3a7be8')).rect(44, 30, 10, 16, hex('#ff8a2a'));
    p.rect(34, 24, 8, 4, hex('#ffe14f'));
    if (f) for (let i = 0; i < 8; i++) p.rect(26 - i * 3, 25 - i, 2, 2, hex('#8fd8ff'));
    hand(p, 44, 42);
  });
  // Super-soaker: big tank on top.
  mk((p, f) => {
    p.rect(18, 26, 44, 10, hex('#2fbf71')).ellipse(42, 20, 14, 7, hex('#ffe14f')).rect(14, 28, 6, 5, hex('#3a7be8'));
    p.rect(48, 34, 10, 16, hex('#2fbf71'));
    p.ellipse(38, 18, 4, 2, hex('#fff6b0'));
    if (f) for (let i = 0; i < 14; i++) p.rect(12 - i * 1.5, 29 - i * 1.5 + (i % 2), 3, 3, hex('#6fd6f5'));
    hand(p, 46, 44);
  });
  // Party cash: a fan of bills.
  mk((p, f) => {
    for (let i = 0; i < 5; i++) p.poly([[40, 46], [30 + i * 5, 14 + (f ? -4 : 0)], [36 + i * 5, 14 + (f ? -4 : 0)], [44, 46]], hex(i % 2 ? '#3fae5a' : '#2f8f48'));
    p.rect(36, 22, 8, 6, hex('#d9f0c0'));
    hand(p, 36, 42);
  });
}

let built = false;
export function buildArt(): void {
  if (built) return;
  built = true;
  const walls = [T.wallpaper, T.wood, T.glass, T.curtain, T.neon, T.marble, T.bar, T.elevator, T.hedge, T.tiki, T.brick, T.djbooth];
  WALL_TEX.push(new Uint32Array(TEX * TEX));
  walls.forEach((f, i) => WALL_TEX.push(tex(f, 11 + i)));
  for (const [i, f] of [T.carpet, T.deck, T.marble, T.water, T.stage, T.floorwood, T.tile].entries()) FLOOR_TEX[i] = texRow(f, 31 + i);
  CEIL_TEX = texRow(T.ceiling, 77);
  buildSky();
  buildItems();
  buildViews();
}
