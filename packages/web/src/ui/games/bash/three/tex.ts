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
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const c = fn(x, y);
      const i = ((size - 1 - y) * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, c[0]));
      data[i + 1] = Math.max(0, Math.min(255, c[1]));
      data[i + 2] = Math.max(0, Math.min(255, c[2]));
      data[i + 3] = c.length > 3 ? c[3] : 255;
    }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestMipmapLinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const S = 64;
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
  // 6 marble.
  T.push(
    makeTexture(S, (x, y) => {
      const v = Math.abs(Math.sin((x + y) * 0.08 + fbm(x, y, S, 30, 5) * 7));
      return sub(mix(hex(0xa8a298), hex(0xc8c2b8), fbm(x, y, S, 31)), v < 0.08 ? 50 : 0);
    }),
  );
  // 7 back bar: shelves of bottles.
  T.push(
    makeTexture(S, (x, y) => {
      const shelf = y % 21;
      if (shelf < 2) return hex(0x4a2e14);
      const slot = Math.floor(x / 5);
      const row = Math.floor(y / 21);
      const h = 9 + hash(slot, row, 40) * 9;
      const up = 21 - shelf;
      const bottle = x % 5 !== 0 && up < h && (up < h - 4 || x % 5 === 2 || x % 5 === 3);
      if (bottle) return mul(hex([0x1e5a2e, 0x7a3e14, 0x5a5a6a, 0x8a2222, 0x9a7a30][Math.floor(hash(slot, row, 41) * 5)]), 0.8 + hash(x, y, 42) * 0.3);
      return mix(hex(0x161210), hex(0x241c14), fbm(x, y, S, 43));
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
    // marble tiles
    makeTexture(S, (x, y) => {
      if (x % 32 === 0 || y % 32 === 0) return hex(0x5a5650);
      const v = Math.abs(Math.sin((x - y) * 0.1 + fbm(x, y, S, 120, 5) * 6));
      return sub(mix(hex(0x98928a), hex(0xbab4aa), fbm(x, y, S, 121)), v < 0.07 ? 40 : 0);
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

export function ceilingTexture(): THREE.DataTexture {
  return makeTexture(S, (x, y) => (x % 32 === 0 || y % 32 === 0 ? hex(0x221c20) : mul(mix(hex(0x3a3432), hex(0x4a4240), fbm(x, y, S, 170)), grime(x, y, 171, 0.35))));
}

/** Near-white fabric grain, tinted per character part. */
export function fabricTexture(): THREE.DataTexture {
  return makeTexture(16, (x, y) => {
    const v = 205 + hash(x, y, 180) * 40 - (x % 4 === 0 ? 16 : 0);
    return [v, v, v];
  });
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
