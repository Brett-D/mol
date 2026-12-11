// Bachelor Bash 3D: procedural textures. Muted, gritty and pixelated (nearest filtering), all made in
// code: no image files except the Bachelor's face.
import * as THREE from 'three';

type RGB = [number, number, number];

function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tileable value noise with octaves (0..1). */
function fbm(x: number, y: number, size: number, seed: number, oct = 4): number {
  let v = 0;
  let amp = 0.5;
  let n = 4;
  for (let o = 0; o < oct; o++) {
    const p = size / n;
    const xi = Math.floor(x / p);
    const yi = Math.floor(y / p);
    const xf = x / p - xi;
    const yf = y / p - yi;
    const c = (a: number, b: number) => hash(((a % n) + n) % n, ((b % n) + n) % n, seed + o * 31);
    const sx = xf * xf * (3 - 2 * xf);
    const sy = yf * yf * (3 - 2 * yf);
    const top = c(xi, yi) + (c(xi + 1, yi) - c(xi, yi)) * sx;
    const bot = c(xi, yi + 1) + (c(xi + 1, yi + 1) - c(xi, yi + 1)) * sx;
    v += (top + (bot - top) * sy) * amp;
    amp *= 0.5;
    n *= 2;
  }
  return v / 0.9375;
}

const hex = (h: number): RGB => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul = (a: RGB, f: number): RGB => [a[0] * f, a[1] * f, a[2] * f];
const sub = (a: RGB, v: number): RGB => [a[0] - v, a[1] - v, a[2] - v];

export function makeTexture(size: number, fn: (x: number, y: number) => number[], opts: { clamp?: boolean } = {}): THREE.DataTexture {
  return makeRectTexture(size, size, fn, opts);
}

export function makeRectTexture(w: number, h: number, fn: (x: number, y: number) => number[], opts: { clamp?: boolean } = {}): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      const i = ((h - 1 - y) * w + x) * 4;
      data[i] = Math.max(0, Math.min(255, c[0]));
      data[i + 1] = Math.max(0, Math.min(255, c[1]));
      data[i + 2] = Math.max(0, Math.min(255, c[2]));
      data[i + 3] = c.length > 3 ? c[3] : 255;
    }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestMipmapLinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const S = 64;

/** 1 on the top/left edge of a rectangle outline (in shadow), 2 on the bottom/right edge (catching light). */
function edge(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  if (x < x0 || x > x1 || y < y0 || y > y1) return 0;
  if (x === x0 || y === y0) return 1;
  if (x === x1 || y === y1) return 2;
  return 0;
}
const grime = (x: number, y: number, seed: number, amt = 0.25) => 1 - amt + fbm(x, y, S, seed) * amt * 1.4;

/** Wall textures by map wall index (1-based, see WALL_NAMES in the shared map). */
export function wallTextures(): THREE.DataTexture[] {
  const T: THREE.DataTexture[] = [makeTexture(4, () => [0, 0, 0])];
  // 1 wallpaper: faded burgundy damask over dark wood wainscot.
  T.push(
    makeTexture(S, (x, y) => {
      if (y > 44) return mul(mix(hex(0x2e1c12), hex(0x40281a), fbm(x, y, S, 3)), y % 10 === 0 || x % 16 === 0 ? 0.6 : 1);
      if (y >= 41) return mix(hex(0x8a6a3a), hex(0x5a4020), (y - 41) / 3);
      const dx = ((x + (Math.floor(y / 16) % 2) * 8) % 16) - 8;
      const dy = (y % 16) - 8;
      const d = Math.abs(dx) + Math.abs(dy);
      const base = mix(hex(0x3e1620), hex(0x52202c), fbm(x, y, S, 1));
      return mul(d < 6 && d > 3 ? mix(base, hex(0x7a5a38), 0.3) : base, grime(x, y, 2, 0.25));
    }),
  );
  // 2 wood panelling.
  T.push(
    makeTexture(S, (x, y) => {
      const plank = Math.floor(x / 16);
      const grain = Math.sin((y + hash(plank, 0, 7) * 40) * 0.35 + fbm(x * 3, y, S, 9) * 6) * 0.5 + 0.5;
      const c = mix(hex(0x34200f), hex(0x553419), grain * 0.6 + hash(plank, 1, 5) * 0.3);
      return x % 16 === 0 ? mul(c, 0.5) : mul(c, grime(x, y, 4, 0.15));
    }),
  );
  // 3 window onto the night skyline.
  T.push(
    makeTexture(S, (x, y) => {
      if (x % 32 < 2 || y < 2 || y > 61) return mix(hex(0x24242a), hex(0x3a3a42), fbm(x, y, S, 12));
      const bx = Math.floor(x / 6);
      const bh = 20 + hash(bx, 0, 13) * 34;
      if (64 - y < bh) {
        const lit = x % 3 === 1 && y % 4 === 1 && hash(x, y, 14) < 0.35;
        return lit ? (hash(x, y, 15) < 0.2 ? hex(0xc06098) : hex(0xc8a058)) : hex(0x0e0e16);
      }
      return hash(x, y, 16) < 0.01 ? hex(0xb8b8d0) : mix(hex(0x070716), hex(0x241632), y / 64);
    }),
  );
  // 4 heavy velvet curtain with a gold pelmet.
  T.push(makeTexture(S, (x, y) => (y < 5 ? mul(hex(0x8a6a2a), grime(x, y, 19, 0.3)) : mul(hex(0x5e0e1c), (0.5 + 0.5 * Math.sin((x / 64) * Math.PI * 10)) * grime(x, y, 20, 0.2) + 0.15))));
  // 5 dark brick under the neon.
  T.push(
    makeTexture(S, (x, y) => {
      const row = Math.floor(y / 8);
      const off = row % 2 ? 8 : 0;
      if (y % 8 === 0 || (x + off) % 16 === 0) return hex(0x141018);
      return mul(mix(hex(0x241c2a), hex(0x342838), hash(Math.floor((x + off) / 16), row, 21)), grime(x, y, 22, 0.3));
    }),
  );
  // 6 marble, in raised panels above and below a brass dado line.
  T.push(
    makeTexture(S, (x, y) => {
      const v = Math.abs(Math.sin((x + y) * 0.08 + fbm(x, y, S, 30, 5) * 7));
      const c = sub(mix(hex(0xb4aa98), hex(0xd0c6b2), fbm(x, y, S, 31)), v < 0.08 ? 45 : 0);
      if (y >= 40 && y <= 42) return y === 41 ? hex(0xb8923a) : hex(0x6a5024);
      const e = Math.max(edge(x, y, 5, 6, 58, 35), edge(x, y, 5, 46, 58, 59));
      return e === 1 ? sub(c, 50) : e === 2 ? mix(c, hex(0xf0e8d8), 0.5) : c;
    }),
  );
  // 7 back bar: shelves of backlit bottles over a panelled wooden counter front with a brass kick plate.
  T.push(
    makeTexture(S, (x, y) => {
      if (y >= 39) {
        if (y >= 60) return mul(hex(0xa07c3c), y === 60 ? 1.2 : 0.9);
        if (y <= 40) return hex(0x1c120a);
        const p = x % 16;
        const c = mix(hex(0x3a2412), hex(0x543418), Math.sin((y + hash(Math.floor(x / 16), 2, 44) * 30) * 0.4 + fbm(x * 3, y, S, 45) * 5) * 0.3 + 0.4);
        return p === 0 ? mul(c, 0.45) : p === 2 || p === 14 || y === 43 || y === 56 ? mul(c, 0.75) : c;
      }
      const shelf = y % 19;
      if (shelf >= 17) return shelf === 17 ? hex(0x6a4a22) : hex(0x2a1a0c);
      const slot = Math.floor(x / 5);
      const row = Math.floor(y / 19);
      const h = 8 + hash(slot, row, 40) * 8;
      const up = 17 - shelf;
      const bottle = x % 5 !== 0 && up < h && (up < h - 4 || x % 5 === 2 || x % 5 === 3);
      if (bottle) return mul(hex([0x2a7a3e, 0x9a4e1a, 0x6a6a7a, 0xaa2a2a, 0xba9a3a, 0x3a5a9a][Math.floor(hash(slot, row, 41) * 6)]), 0.85 + hash(x, y, 42) * 0.35 + (x % 5 === 1 ? 0.3 : 0));
      // Warm backlight glowing up the mirrored back wall.
      return mix(hex(0x2a1a10), hex(0x8a5a24), Math.pow(1 - shelf / 17, 2) * 0.8 + fbm(x, y, S, 43) * 0.15);
    }),
  );
  // 8 brass elevator doors.
  T.push(
    makeTexture(S, (x, y) => {
      if (y < 6) return hex(0x161616);
      if (x === 31 || x === 32) return hex(0x30220c);
      const p = (x % 32) / 32;
      return mul(mix(hex(0x6a4c1e), hex(0xa07c3c), 0.5 + Math.sin(p * Math.PI) * 0.4), grime(x, y, 50, 0.25));
    }),
  );
  // 9 hedge.
  T.push(makeTexture(S, (x, y) => mul(mix(hex(0x142e12), hex(0x2e5a22), fbm(x * 2, y * 2, S, 60, 5)), 0.7 + hash(x, y, 61) * 0.4)));
  // 10 bamboo.
  T.push(
    makeTexture(S, (x, y) => {
      const pole = x % 8;
      const c = pole === 0 ? hex(0x30220c) : mix(hex(0x7a5c28), hex(0x987436), Math.sin((pole / 8) * Math.PI));
      return mul(c, (y % 16 < 2 ? 0.7 : 1) * grime(x, y, 70, 0.15));
    }),
  );
  // 11 brick parapet.
  T.push(
    makeTexture(S, (x, y) => {
      const row = Math.floor(y / 8);
      const off = row % 2 ? 8 : 0;
      if (y % 8 === 0 || (x + off) % 16 === 0) return hex(0x5a544c);
      return mul(mix(hex(0x5a2a1e), hex(0x7a3624), hash(Math.floor((x + off) / 16), row, 80)), grime(x, y, 81, 0.3));
    }),
  );
  // 12 speaker wall.
  T.push(
    makeTexture(S, (x, y) => {
      const r = Math.hypot((x % 32) - 16, (y % 32) - 16);
      if (r < 12) return r < 4 ? hex(0x404040) : mul(hex(0x202020), 0.8 + 0.2 * Math.sin(r * 2));
      return mul(hex(0x121212), grime(x, y, 90, 0.2));
    }),
  );
  return T;
}

/** Floor textures by FLOOR_NAMES index. */
export function floorTextures(): THREE.DataTexture[] {
  return [
    // carpet: a muted casino swirl
    makeTexture(S, (x, y) => {
      const v = Math.sin(x * 0.4 + Math.sin(y * 0.3) * 2) + Math.sin(y * 0.4 + Math.sin(x * 0.25) * 2);
      const base = mix(hex(0x24122a), hex(0x3e1a32), fbm(x, y, S, 100));
      const c = v > 1.1 ? mix(base, hex(0x8a5e2a), 0.5) : v < -1.2 ? mix(base, hex(0x1a4e50), 0.45) : base;
      return mul(c, grime(x, y, 101, 0.25));
    }),
    // deck boards
    makeTexture(S, (x, y) => {
      const c = mix(hex(0x5a3e22), hex(0x7a5430), hash(Math.floor(y / 8), 0, 110) * 0.6 + fbm(x, y * 3, S, 111) * 0.4);
      return y % 8 === 0 ? mul(c, 0.45) : mul(c, grime(x, y, 112, 0.2));
    }),
    // marble: a checkerboard of cream and smoky taupe with little brass-and-onyx diamonds at the corners
    makeTexture(S, (x, y) => {
      const lx = x % 32;
      const ly = y % 32;
      if (lx === 0 || ly === 0) return hex(0x2e2620);
      const d = Math.min(lx, 32 - lx) + Math.min(ly, 32 - ly);
      if (d < 6) return d < 3 ? hex(0xb08c34) : hex(0x14201c);
      const dark = (Math.floor(x / 32) + Math.floor(y / 32)) % 2 === 1;
      const v = Math.abs(Math.sin((x - y) * 0.1 + fbm(x, y, S, 120, 5) * 6));
      const base = dark ? mix(hex(0x4e4036), hex(0x64544a), fbm(x, y, S, 121)) : mix(hex(0xbcb09c), hex(0xd4c8b4), fbm(x, y, S, 121));
      return v < 0.07 ? (dark ? mix(base, hex(0xc8b8a0), 0.35) : sub(base, 40)) : base;
    }),
    // pool water (scrolled to animate)
    makeTexture(S, (x, y) => {
      const w = Math.sin(x * 0.3926 + Math.sin(y * 0.1963) * 2.2) + Math.sin(y * 0.2945 + Math.sin(x * 0.1963) * 2.2);
      return mix(hex(0x0c3e5c), hex(0x3a96b8), Math.max(0, w) * 0.4 + fbm(x, y, S, 130) * 0.2);
    }),
    // stage: polished black boards
    makeTexture(S, (x, y) => (y % 16 === 0 ? hex(0x2a2830) : mix(hex(0x0e0d12), hex(0x1c1a22), fbm(x, y * 4, S, 140)))),
    // wood floor
    makeTexture(S, (x, y) => {
      const plank = Math.floor(y / 6);
      const shift = Math.floor(hash(plank, 0, 150) * 64);
      const c = mix(hex(0x40280f), hex(0x5c3a1e), hash(plank, Math.floor((x + shift) / 32), 151) * 0.5 + fbm(x * 3, y, S, 152) * 0.4);
      return y % 6 === 0 || (x + shift) % 32 < 1 ? mul(c, 0.5) : c;
    }),
    // bathroom tile
    makeTexture(S, (x, y) => (x % 16 === 0 || y % 16 === 0 ? hex(0x6a7880) : mul(mix(hex(0xb0b8bc), hex(0xc8ced0), fbm(x, y, S, 160)), grime(x, y, 161, 0.2)))),
  ];
}

/** Smooth plaster for the dropped soffits round the edge of a room. */
export function ceilingTexture(): THREE.DataTexture {
  return makeTexture(S, (x, y) => mul(mix(hex(0x4e4644), hex(0x5c5450), fbm(x, y, S, 170)), grime(x, y, 171, 0.2)));
}

/** The raised middle of a ceiling: one deep coffer per tile, dark beams with a gold bead round a lighter panel. */
export function cofferTexture(): THREE.DataTexture {
  return makeTexture(S, (x, y) => {
    const d = Math.min(x, 63 - x, y, 63 - y);
    if (d < 5) return mul(mix(hex(0x261a12), hex(0x34261a), fbm(x, y, S, 172)), d === 4 ? 0.7 : 1);
    if (d === 7) return hex(0x9a7a34);
    const lift = Math.min(1, (d - 5) / 14);
    return mul(mix(hex(0x36302c), hex(0x524842), lift * 0.8 + fbm(x, y, S, 173) * 0.2), grime(x, y, 174, 0.15));
  });
}

/** A grain for static props (their colour comes from baked vertex colours). */
export function propTexture(): THREE.DataTexture {
  return makeTexture(16, (x, y) => {
    const v = (226 + hash(x, y, 190) * 29) * (1.04 - (y / 15) * 0.12);
    return [v, v, v];
  });
}

/** A rug sized to its rectangle of tiles (16 px a tile): 0 lobby medallion, 1 lounge lattice, 2 bedroom shag, 3 casino. */
export function rugTexture(wt: number, ht: number, style: number): THREE.DataTexture {
  const W = wt * 16;
  const H = ht * 16;
  const P = [
    { field: [0x4a1018, 0x62182a], band: 0x161a34, trim: 0xb08c34, motif: 0x1e2440 },
    { field: [0x123234, 0x1a4446], band: 0x4a1424, trim: 0xa8862e, motif: 0x8a6a2a },
    { field: [0x7e7262, 0x948672], band: 0x4a2e1a, trim: 0x2e1c10, motif: 0x6a5e4e },
    { field: [0x3a0a10, 0x521018], band: 0x0e0e12, trim: 0xc8a03a, motif: 0x14141c },
  ][style % 4];
  const t = makeRectTexture(W, H, (x, y) => {
    const d = Math.min(x, W - 1 - x, y, H - 1 - y);
    if (d < 2) return hex(P.trim);
    if (d < 7) return (x + y) % 4 === 0 && d === 4 ? hex(P.trim) : hex(P.band);
    if (d === 7) return hex(P.trim);
    let c = mix(hex(P.field[0]), hex(P.field[1]), fbm(x % 64, y % 64, S, 200 + style));
    if (style === 2) return mul(c, 0.85 + hash(x, y, 201) * 0.3);
    const cx = Math.abs(x - W / 2) / (W / 2);
    const cy = Math.abs(y - H / 2) / (H / 2);
    if (style === 0 || style === 3) {
      const m = cx * 0.9 + cy;
      if (m < 0.42) c = m > 0.36 ? hex(P.trim) : m < 0.14 ? hex(P.trim) : hex(P.motif);
      const k = (1 - cx) * 0.9 + (1 - cy);
      if (k < 0.3) c = k > 0.25 ? hex(P.trim) : hex(P.motif);
    } else {
      const u = (x + y) % 16;
      const v = (x - y + 1024) % 16;
      if (u === 0 || v === 0) c = hex(P.motif);
      else if ((u === 8 && v === 8) || (u === 8 && v === 7)) c = hex(P.trim);
    }
    return c;
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export const ART_COUNT = 4;

/** Four little paintings side by side (32x24 each): desert sunset, neon cocktail, card suits, moonlit beach. */
export function artTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32 * ART_COUNT;
  c.height = 24;
  const g = c.getContext('2d')!;
  const px = (x: number, y: number, col: string, w = 1, h = 1) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  };
  // Desert sunset.
  for (let y = 0; y < 24; y++) px(0, y, ['#3a1a4a', '#6a2a5a', '#a83a4a', '#d86a3a', '#f0a040', '#f8d070'][Math.min(5, Math.floor(y / 3))], 32, 1);
  g.fillStyle = '#ffe8a0';
  g.beginPath();
  g.arc(20, 15, 4, 0, Math.PI * 2);
  g.fill();
  px(0, 17, '#3a1a22', 32, 7);
  px(3, 12, '#3a1a22', 9, 5);
  px(5, 10, '#3a1a22', 5, 2);
  px(25, 11, '#1e3a1e', 2, 8);
  px(23, 13, '#1e3a1e', 2, 3);
  px(27, 12, '#1e3a1e', 2, 3);
  // Neon cocktail.
  px(32, 0, '#0c0c22', 32, 24);
  g.strokeStyle = '#ff4fd8';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(39.5, 5.5);
  g.lineTo(56.5, 5.5);
  g.lineTo(48.5, 13.5);
  g.closePath();
  g.moveTo(48.5, 13.5);
  g.lineTo(48.5, 19.5);
  g.moveTo(44.5, 19.5);
  g.lineTo(52.5, 19.5);
  g.stroke();
  px(50, 7, '#7aff5a', 2, 2);
  g.strokeStyle = '#3ff0ff';
  g.strokeRect(33.5, 1.5, 29, 21);
  // Card suits.
  px(64, 0, '#e8dcc0', 32, 24);
  g.strokeStyle = '#b08c34';
  g.strokeRect(65.5, 1.5, 29, 21);
  g.fillStyle = '#b01e2a';
  g.beginPath();
  g.arc(70, 9, 3, 0, Math.PI * 2);
  g.arc(76, 9, 3, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(67, 10);
  g.lineTo(79, 10);
  g.lineTo(73, 18);
  g.fill();
  g.fillStyle = '#141014';
  g.beginPath();
  g.moveTo(87, 5);
  g.lineTo(93, 13);
  g.lineTo(81, 13);
  g.fill();
  g.beginPath();
  g.arc(84, 13, 3, 0, Math.PI * 2);
  g.arc(90, 13, 3, 0, Math.PI * 2);
  g.fill();
  px(86, 14, '#141014', 2, 5);
  // Moonlit beach.
  for (let y = 0; y < 24; y++) px(96, y, y < 14 ? (y < 7 ? '#0a1030' : '#1a2050') : y < 18 ? '#1a3a5a' : '#c8b080', 32, 1);
  g.fillStyle = '#f0ecd0';
  g.beginPath();
  g.arc(120, 5, 3, 0, Math.PI * 2);
  g.fill();
  px(108, 15, '#6a7aa0', 10, 1);
  px(101, 8, '#14100c', 2, 12);
  for (const [dx, dy] of [
    [-5, 0],
    [-3, -1],
    [2, -1],
    [4, 0],
    [-1, -2],
  ])
    px(102 + dx, 7 + dy, '#0e2a14', 4, 2);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The view out of the suite's windows: the Strip at night, 4 tiles wide. */
export function stripTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const px = (x: number, y: number, col: string, w = 1, h = 1) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  };
  for (let y = 0; y < H; y++) {
    const k = y / H;
    const col = mix(hex(0x060614), hex(0x4a1e40), Math.pow(k, 1.6));
    px(0, y, `rgb(${col.map(Math.round).join(',')})`, W, 1);
  }
  for (let i = 0; i < 70; i++) px(Math.floor(hash(i, 1, 300) * W), Math.floor(hash(i, 2, 300) * 26), hash(i, 3, 300) < 0.3 ? '#f0e8c8' : '#8a88a8');
  // Far mountains.
  for (let x = 0; x < W; x++) {
    const h = 6 + Math.sin(x * 0.05) * 3 + Math.sin(x * 0.13 + 1) * 2;
    px(x, 50 - h, '#1c1028', 1, h);
  }
  // A searchlight beam.
  g.fillStyle = 'rgba(180,200,255,0.12)';
  g.beginPath();
  g.moveTo(186, 32);
  g.lineTo(150, 0);
  g.lineTo(162, 0);
  g.fill();
  const WIN = ['#d8a85a', '#c8b070', '#e8d0a0', '#a8c8e8', '#d86aa8'];
  const NEON = ['#ff4fd8', '#3ff0ff', '#ffcf5a', '#7aff7a', '#ff6a3a'];
  // Towers.
  let x = 0;
  let i = 0;
  while (x < W) {
    const w = 7 + Math.floor(hash(i, 0, 310) * 12);
    const h = 12 + Math.floor(hash(i, 1, 310) * 30);
    const top = 58 - h;
    px(x, top, '#0e0c16', w - 1, h);
    for (let wy = top + 3; wy < 57; wy += 2) for (let wx = x + 1; wx < x + w - 2; wx += 2) if (hash(wx, wy, 311 + i) < 0.42) px(wx, wy, WIN[Math.floor(hash(wx, wy, 312) * WIN.length)]);
    if (hash(i, 2, 310) < 0.55) px(x, top, NEON[i % NEON.length], w - 1, 1), px(x, top + 2, NEON[(i + 2) % NEON.length], w - 1, 1);
    if (hash(i, 3, 310) < 0.3) for (let sy = top + 4; sy < top + 14 && sy < 56; sy++) px(x + Math.floor(w / 2) - 1, sy, NEON[(i + sy) % NEON.length]);
    x += w + Math.floor(hash(i, 4, 310) * 3);
    i++;
  }
  // A slender observation tower with a pod and a spire.
  px(60, 10, '#16141e', 3, 48);
  px(57, 12, '#16141e', 9, 4);
  px(57, 13, '#ffcf5a', 9, 1);
  px(61, 3, '#16141e', 1, 7);
  px(61, 2, '#ff3a3a');
  // A dark pyramid with a beam of light from its tip.
  g.fillStyle = 'rgba(220,235,255,0.35)';
  g.fillRect(185, 0, 2, 32);
  g.fillStyle = '#100e18';
  g.beginPath();
  g.moveTo(186, 32);
  g.lineTo(204, 58);
  g.lineTo(168, 58);
  g.fill();
  // The boulevard: headlights one way, tail lights the other.
  px(0, 58, '#120c12', W, 6);
  for (let k = 0; k < W; k += 3) {
    if (hash(k, 0, 320) < 0.6) px(k, 59, hash(k, 1, 320) < 0.5 ? '#fff0c0' : '#f0f0ff');
    if (hash(k, 2, 320) < 0.6) px(k + 1, 61, '#ff3a2a');
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Near-white fabric grain, tinted per character part: light at the top of each part, a little darker at
 * the bottom (cheap occlusion), with a faint weave and a seam. */
export function fabricTexture(): THREE.DataTexture {
  return makeTexture(16, (x, y) => {
    const v = (214 + hash(x, y, 180) * 30 - (x % 4 === 0 ? 10 : 0) - ((x + y) % 2) * 6) * (1.06 - (y / 15) * 0.26) - (x === 8 ? 12 : 0);
    return [v, v, v];
  });
}

// ---------------------------------------------------------------- pixel faces

export const FACE_COLS = 8;
export const FACE_ROWS = 4;

type Eyes = 'dot' | 'wide' | 'sleepy' | 'wink' | 'lash' | 'closed';
type Brows = 'none' | 'thin' | 'thick' | 'angry' | 'raised';
type Mouth = 'smile' | 'grin' | 'flat' | 'frown' | 'o' | 'smirk' | 'lips' | 'lipsfrown' | 'sing';
type Extra = 'none' | 'stubble' | 'beard' | 'moustache' | 'glasses' | 'freckles' | 'sideburns';
interface FaceSpec {
  eyes: Eyes;
  iris?: string;
  brows: Brows;
  mouth: Mouth;
  extra?: Extra;
}

/** Face index in the atlas, by who wears it (players 0-11 vary by id). */
export const FACES = { player: 0, players: 12, pooper: 12, neighbour: 13, paparazzi: 14, bouncer: 15, singer: 16, planner: 17, manager: 18, mother: 19, showgirl: 20, revue: 21, king: 22 } as const;

const FACE_SPECS: FaceSpec[] = [
  { eyes: 'dot', brows: 'thin', mouth: 'smile' },
  { eyes: 'wide', iris: '#2a5a9a', brows: 'thick', mouth: 'grin' },
  { eyes: 'sleepy', brows: 'thin', mouth: 'smirk', extra: 'stubble' },
  { eyes: 'wide', iris: '#4a2a14', brows: 'raised', mouth: 'smile', extra: 'moustache' },
  { eyes: 'dot', brows: 'thick', mouth: 'grin', extra: 'beard' },
  { eyes: 'wide', iris: '#3a6a3a', brows: 'thin', mouth: 'smile', extra: 'freckles' },
  { eyes: 'wide', iris: '#4a2a14', brows: 'thin', mouth: 'grin', extra: 'glasses' },
  { eyes: 'lash', iris: '#2a5a9a', brows: 'thin', mouth: 'lips' },
  { eyes: 'dot', brows: 'angry', mouth: 'smirk' },
  { eyes: 'wide', iris: '#2a5a9a', brows: 'thin', mouth: 'grin', extra: 'stubble' },
  { eyes: 'wink', brows: 'thick', mouth: 'grin' },
  { eyes: 'lash', iris: '#4a2a14', brows: 'raised', mouth: 'lips', extra: 'freckles' },
  // Mobs.
  { eyes: 'dot', brows: 'angry', mouth: 'frown' },
  { eyes: 'wide', iris: '#4a2a14', brows: 'angry', mouth: 'o' },
  { eyes: 'wink', brows: 'raised', mouth: 'grin', extra: 'stubble' },
  { eyes: 'dot', brows: 'thick', mouth: 'flat', extra: 'stubble' },
  { eyes: 'closed', brows: 'raised', mouth: 'sing', extra: 'sideburns' },
  { eyes: 'wide', iris: '#3a6a3a', brows: 'angry', mouth: 'lipsfrown' },
  { eyes: 'dot', brows: 'angry', mouth: 'frown', extra: 'moustache' },
  { eyes: 'lash', iris: '#4a2a14', brows: 'angry', mouth: 'lipsfrown' },
  // Performers.
  { eyes: 'lash', iris: '#4a2a14', brows: 'thin', mouth: 'lips' },
  { eyes: 'wide', iris: '#4a2a14', brows: 'raised', mouth: 'grin' },
  { eyes: 'sleepy', brows: 'thick', mouth: 'smirk', extra: 'sideburns' },
];

/** All the pixel faces in one atlas: 16x16 cells drawn onto the front of a head (eyes on row 7-8, mouth on 13). */
export function faceAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = FACE_COLS * 16;
  c.height = FACE_ROWS * 16;
  const g = c.getContext('2d')!;
  FACE_SPECS.forEach((f, i) => {
    const ox = (i % FACE_COLS) * 16;
    const oy = Math.floor(i / FACE_COLS) * 16;
    const px = (x: number, y: number, col: string, w = 1, h = 1) => {
      g.fillStyle = col;
      g.fillRect(ox + x, oy + y, w, h);
    };
    const DARK = '#1a1214';
    const BROW = '#2e1e12';
    const MOUTH = '#6a2024';
    const extra = f.extra ?? 'none';
    if (extra === 'stubble' || extra === 'beard' || extra === 'sideburns') {
      const col = '#3a2a1e';
      if (extra === 'beard') {
        for (let y = 11; y < 16; y++) px(4 + Math.max(0, y - 14), y, col, 8 - Math.max(0, y - 14) * 2, 1);
        px(3, 9, col, 1, 4);
        px(12, 9, col, 1, 4);
      } else if (extra === 'sideburns') {
        px(2, 7, col, 2, 6);
        px(12, 7, col, 2, 6);
      } else for (let y = 12; y < 16; y++) for (let x = 4; x < 12; x++) if ((x + y) % 2 === 0) px(x, y, col);
    }
    for (const [ex, side] of [
      [4, -1],
      [10, 1],
    ] as const) {
      const iris = f.iris ?? DARK;
      if (f.eyes === 'dot') px(ex + (side < 0 ? 1 : 0), 7, DARK, 1, 2);
      else if (f.eyes === 'wide' || f.eyes === 'lash') {
        px(ex, 7, '#f0ece8', 2, 2);
        px(ex + (side < 0 ? 1 : 0), 7, iris, 1, 2);
        if (f.eyes === 'lash') px(ex - (side < 0 ? 1 : -2), 6, DARK, 1, 1), px(ex, 6, DARK, 2, 1);
      } else if (f.eyes === 'sleepy') {
        px(ex, 7, DARK, 2, 1);
        px(ex, 8, '#f0ece8', 2, 1);
        px(ex + (side < 0 ? 1 : 0), 8, iris, 1, 1);
      } else if (f.eyes === 'closed' || (f.eyes === 'wink' && side > 0)) {
        px(ex, 8, DARK, 2, 1);
        px(ex + (side < 0 ? -1 : 2), 7, DARK, 1, 1);
      } else px(ex + (side < 0 ? 1 : 0), 7, DARK, 1, 2);
      if (f.brows === 'thin') px(ex, 5, BROW, 2, 1);
      else if (f.brows === 'thick') px(ex - (side < 0 ? 1 : 0), 5, BROW, 3, 1);
      else if (f.brows === 'raised') px(ex, 4, BROW, 2, 1);
      else if (f.brows === 'angry') {
        px(ex - (side < 0 ? 1 : 0), side < 0 ? 4 : 6, BROW, 2, 1);
        px(ex + (side < 0 ? 1 : 0), 5, BROW, 2, 1);
      }
    }
    switch (f.mouth) {
      case 'smile':
        px(6, 12, MOUTH, 4, 1);
        px(5, 11, MOUTH);
        px(10, 11, MOUTH);
        break;
      case 'grin':
        px(5, 11, MOUTH, 6, 1);
        px(6, 12, '#f0ece0', 4, 1);
        px(6, 13, MOUTH, 4, 1);
        break;
      case 'flat':
        px(6, 12, MOUTH, 4, 1);
        break;
      case 'frown':
        px(6, 12, MOUTH, 4, 1);
        px(5, 13, MOUTH);
        px(10, 13, MOUTH);
        break;
      case 'o':
        px(7, 11, MOUTH, 2, 3);
        px(6, 12, MOUTH, 4, 1);
        break;
      case 'sing':
        px(6, 11, MOUTH, 4, 3);
        px(7, 12, '#2a0a0e', 2, 1);
        break;
      case 'smirk':
        px(6, 12, MOUTH, 4, 1);
        px(10, 11, MOUTH);
        break;
      case 'lips':
        px(6, 12, '#b02a4a', 4, 1);
        px(5, 11, '#b02a4a');
        px(10, 11, '#b02a4a');
        px(7, 13, '#b02a4a', 2, 1);
        break;
      case 'lipsfrown':
        px(6, 12, '#a02a3a', 4, 1);
        px(5, 13, '#a02a3a');
        px(10, 13, '#a02a3a');
        break;
    }
    if (extra === 'moustache') px(5, 11, '#2e1e12', 6, 1), px(5, 12, '#2e1e12'), px(10, 12, '#2e1e12');
    if (extra === 'freckles') for (const [x, y] of [[3, 9], [5, 10], [10, 10], [12, 9]]) px(x, y, '#9a5a3a');
    if (extra === 'glasses') {
      g.strokeStyle = '#141014';
      g.lineWidth = 1;
      g.strokeRect(ox + 3.5, oy + 6.5, 4, 3);
      g.strokeRect(ox + 8.5, oy + 6.5, 4, 3);
      px(7, 7, '#141014', 2, 1);
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A glowing neon sign. */
export function signTexture(text: string, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0a0610';
  g.fillRect(0, 0, 128, 32);
  g.font = 'bold 19px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = color;
  g.shadowBlur = 8;
  g.fillStyle = color;
  g.fillText(text, 64, 17);
  g.shadowBlur = 0;
  g.globalAlpha = 0.55;
  g.fillStyle = '#fff';
  g.fillText(text, 64, 17);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The night skyline panorama for outdoor maps. */
export function skylineTexture(): THREE.DataTexture {
  const W = 256;
  const data = new Uint8Array(W * 128 * 4);
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < W; x++) {
      const up = y / 128;
      let c: RGB = mix(hex(0x3a1e3a), hex(0x05050f), Math.pow(up, 0.6));
      const bx = Math.floor(x / 7);
      const bh = 0.12 + hash(bx, 0, 200) * 0.32 + (hash(bx, 1, 201) < 0.08 ? 0.2 : 0);
      if (up < bh) {
        c = hex(0x0c0a14);
        if (x % 3 === 1 && y % 4 === 1 && hash(x, y, 202) < 0.3) c = hash(x, y, 203) < 0.2 ? hex(0xc8609a) : hex(0xc89a50);
      } else if (hash(x, y, 204) < 0.004 && up > 0.4) c = hex(0xd0d0e0);
      const i = (y * W + x) * 4;
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  const t = new THREE.DataTexture(data, W, 128, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** A texture from a pixel-art sprite (the glowing power-up icons). */
export function spriteTexture(s: { w: number; h: number; px: Uint32Array }): THREE.DataTexture {
  const data = new Uint8Array(s.w * s.h * 4);
  for (let y = 0; y < s.h; y++)
    for (let x = 0; x < s.w; x++) {
      const c = s.px[y * s.w + x];
      const i = ((s.h - 1 - y) * s.w + x) * 4;
      data[i] = c & 255;
      data[i + 1] = (c >> 8) & 255;
      data[i + 2] = (c >> 16) & 255;
      data[i + 3] = c >>> 24;
    }
  const t = new THREE.DataTexture(data, s.w, s.h, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
