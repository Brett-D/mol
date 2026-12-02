/**
 * Bomber Arena's pixel art: all original, drawn in code on tiny canvases (16x16 per tile) that are
 * cached and scaled up with nearest-neighbour sampling.
 */
import { F_CENTER, I_BOMB, I_FIRE, I_SPEED, T_PILLAR, T_SOFT, T_WALL, dirBit } from '@mol/shared/bomber';

export const TILE = 16;

export interface PlayerColour {
  name: string;
  main: string;
  dark: string;
  light: string;
}

/** One suit colour per player slot. */
export const COLOURS: PlayerColour[] = [
  { name: 'Red', main: '#e8483a', dark: '#9e2a1e', light: '#ffa293' },
  { name: 'Blue', main: '#3a7ee8', dark: '#1d4aa0', light: '#a3c8ff' },
  { name: 'White', main: '#eef0f4', dark: '#9aa3b2', light: '#ffffff' },
  { name: 'Purple', main: '#9a52dc', dark: '#5e2c94', light: '#d8b0ff' },
  // Bomber Royale's crowd gets more suits.
  { name: 'Green', main: '#3fb04a', dark: '#1f6e2a', light: '#a6f0a0' },
  { name: 'Orange', main: '#f08a1c', dark: '#a0520a', light: '#ffc98a' },
  { name: 'Yellow', main: '#f2d02a', dark: '#a08410', light: '#fff3a0' },
  { name: 'Cyan', main: '#2ac4d0', dark: '#137a84', light: '#a6f2f8' },
  { name: 'Pink', main: '#f06aa8', dark: '#a0306a', light: '#ffc0dc' },
  { name: 'Black', main: '#4a4a58', dark: '#22222c', light: '#9090a4' },
];

type Ctx = CanvasRenderingContext2D;
const cache = new Map<string, HTMLCanvasElement>();

function sprite(key: string, draw: (g: Ctx) => void, w = TILE, h = TILE): HTMLCanvasElement {
  let c = cache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    draw(g);
    cache.set(key, c);
  }
  return c;
}

function rect(g: Ctx, x: number, y: number, w: number, h: number, colour: string): void {
  g.fillStyle = colour;
  g.fillRect(x, y, w, h);
}

/** Draws a pixel map: one character per pixel, '.' is transparent. */
function pixels(g: Ctx, rows: readonly string[], pal: Record<string, string>, ox = 0, oy = 0): void {
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = pal[row[x]];
      if (c) rect(g, ox + x, oy + y, 1, 1, c);
    }
  });
}

function disc(g: Ctx, cx: number, cy: number, r: number, colour: string): void {
  g.fillStyle = colour;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) g.fillRect(x, y, 1, 1);
    }
  }
}

/* ---------- Arena tiles ---------- */

/** Grass floor; `shade` darkens the top where a block above casts a shadow. */
export function floorSprite(shade: boolean): HTMLCanvasElement {
  return sprite(`floor${+shade}`, (g) => {
    rect(g, 0, 0, TILE, TILE, '#4b9440');
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const h = (x * 37 + y * 91 + x * y * 7) % 19;
        if (h === 0) rect(g, x, y, 1, 1, '#3d7f34');
        else if (h === 7) rect(g, x, y, 1, 1, '#5cab4e');
      }
    }
    rect(g, 0, TILE - 1, TILE, 1, '#44883a');
    rect(g, TILE - 1, 0, 1, TILE, '#44883a');
    if (shade) {
      rect(g, 0, 0, TILE, 4, 'rgba(0,24,0,0.32)');
      rect(g, 0, 4, TILE, 1, 'rgba(0,24,0,0.15)');
    }
  });
}

export function blockSprite(tile: number): HTMLCanvasElement {
  return sprite(`block${tile}`, (g) => {
    if (tile === T_PILLAR) {
      // A riveted stone pillar seen slightly from above: lit top, darker front face.
      rect(g, 0, 0, 16, 16, '#2a2d33');
      rect(g, 1, 1, 14, 14, '#8e949c');
      rect(g, 1, 1, 14, 1, '#d3d8de');
      rect(g, 1, 1, 1, 11, '#c2c7ce');
      rect(g, 14, 1, 1, 11, '#6a7077');
      rect(g, 1, 12, 14, 3, '#5c6168');
      rect(g, 1, 12, 14, 1, '#474b51');
      rect(g, 5, 4, 6, 5, '#a9afb7');
      rect(g, 5, 4, 6, 1, '#e3e7ec');
      rect(g, 10, 5, 1, 4, '#6c7178');
      rect(g, 5, 8, 6, 1, '#6c7178');
      for (const x of [3, 12]) rect(g, x, 13, 1, 1, '#a9afb7');
    } else if (tile === T_SOFT) {
      // A wooden crate.
      rect(g, 0, 0, 16, 16, '#4a2a10');
      rect(g, 1, 1, 14, 14, '#b9783c');
      rect(g, 1, 1, 14, 1, '#e3a868');
      rect(g, 1, 5, 14, 1, '#7d4a1e');
      rect(g, 1, 10, 14, 1, '#7d4a1e');
      rect(g, 1, 6, 14, 1, '#cf8e4e');
      rect(g, 1, 11, 14, 1, '#cf8e4e');
      rect(g, 1, 1, 2, 14, '#8c5426');
      rect(g, 13, 1, 2, 14, '#8c5426');
      rect(g, 1, 13, 14, 2, '#6e3f18');
      for (let t = 0; t < 8; t++) rect(g, 4 + t, 9 - Math.floor(t / 2), 1, 1, '#8c5426');
      for (const [x, y] of [
        [2, 3],
        [13, 3],
        [2, 11],
        [13, 11],
      ]) {
        rect(g, x, y, 1, 1, '#f0dcb0');
      }
    } else if (tile === T_WALL) {
      // Sudden-death wall: a dark steel plate with a hazard stripe.
      rect(g, 0, 0, 16, 16, '#15161f');
      rect(g, 1, 1, 14, 14, '#545a78');
      rect(g, 1, 1, 14, 1, '#8b92b4');
      rect(g, 1, 12, 14, 3, '#383c52');
      for (let y = 6; y < 10; y++) for (let x = 1; x < 15; x++) rect(g, x, y, 1, 1, ((x + y) >> 1) % 2 ? '#f0c020' : '#22232b');
      for (const [x, y] of [
        [2, 2],
        [13, 2],
        [2, 13],
        [13, 13],
      ]) {
        rect(g, x, y, 1, 1, '#b8bfdc');
      }
    }
  });
}

/* ---------- Bombs and flames ---------- */

/** A bomb, pulsing through frames 0-2 (the spark flickers too). */
export function bombSprite(frame: number): HTMLCanvasElement {
  const f = ((frame % 3) + 3) % 3;
  return sprite(`bomb${f}`, (g) => {
    const r = [5.6, 6.1, 6.6][f];
    disc(g, 7.5, 9.5, r, '#0c0c14');
    disc(g, 7.5, 9.5, r - 1, '#262636');
    disc(g, 5.8, 7.6, 1.7, '#5e5e7a');
    rect(g, 5, 7, 1, 1, '#ffffff');
    rect(g, 7, 2, 3, 2, '#8a8a99');
    rect(g, 7, 2, 3, 1, '#b8b8c8');
    rect(g, 10, 2, 1, 1, '#8b6a3a');
    rect(g, 11, 1, 1, 1, '#8b6a3a');
    const spark = ['#ffe14a', '#ff8a1f', '#ffffff'][f];
    rect(g, 12, 0, 1, 1, spark);
    rect(g, 13, 1, 1, 1, spark);
    rect(g, 12, 1, 1, 1, '#ffffff');
    if (f !== 1) rect(g, 13, 0, 1, 1, '#ffd000');
  });
}

const FLAME_LAYERS: [number, string][][] = [
  [
    [14, '#ff4b1f'],
    [10, '#ffa21f'],
    [5, '#fff4b8'],
  ],
  [
    [12, '#ff4b1f'],
    [8, '#ffb22a'],
    [3, '#fff4b8'],
  ],
  [
    [8, '#e8361a'],
    [4, '#ff8a1f'],
    [1, '#ffd890'],
  ],
];

/** A flame tile: arms towards each connected neighbour (bits), and a ball at the centre. */
export function flameSprite(bits: number, frame: number): HTMLCanvasElement {
  const f = Math.max(0, Math.min(2, frame));
  return sprite(`flame${bits}.${f}`, (g) => {
    for (const [t, colour] of FLAME_LAYERS[f]) {
      const a = 8 - t / 2;
      if (bits & dirBit(1)) rect(g, a, 0, t, 8, colour);
      if (bits & dirBit(3)) rect(g, a, 8, t, 8, colour);
      if (bits & dirBit(4)) rect(g, 0, a, 8, t, colour);
      if (bits & dirBit(2)) rect(g, 8, a, 8, t, colour);
      disc(g, 8, 8, t / 2 + (bits & F_CENTER ? 1 : 0), colour);
    }
  });
}

/* ---------- Power-ups ---------- */

const ICONS: Record<number, { bg: string; light: string; dark: string; rows: string[]; pal: Record<string, string> }> = {
  [I_BOMB]: {
    bg: '#3a6fd8',
    light: '#8fb4ff',
    dark: '#1d3f8a',
    rows: ['......y.', '.....k..', '..kkkk..', '.kkkkkk.', '.kwkkkk.', '.kkkkkk.', '.kkkkkk.', '..kkkk..'],
    pal: { k: '#15151f', w: '#ffffff', y: '#ffd23f' },
  },
  [I_FIRE]: {
    bg: '#d8402a',
    light: '#ff9a80',
    dark: '#8a1e10',
    rows: ['....o...', '...oo...', '..ooyo..', '..oyyo.o', '.oyywyoo', '.oywwyo.', '.oywwyo.', '..oooo..'],
    pal: { o: '#ff8a1a', y: '#ffd23f', w: '#fff6c0' },
  },
  [I_SPEED]: {
    bg: '#2a9a4a',
    light: '#86e09c',
    dark: '#135c28',
    rows: ['....ww..', '...ww...', '..ww....', '.wwwwww.', '....ww..', '...ww...', '..ww....', '.w......'],
    pal: { w: '#fff27a' },
  },
};

export function itemSprite(item: number): HTMLCanvasElement {
  return sprite(`item${item}`, (g) => {
    const it = ICONS[item];
    if (!it) return;
    rect(g, 1, 1, 14, 14, '#14141c');
    rect(g, 2, 2, 12, 12, it.bg);
    rect(g, 2, 2, 12, 1, it.light);
    rect(g, 2, 2, 1, 12, it.light);
    rect(g, 2, 13, 12, 1, it.dark);
    rect(g, 13, 2, 1, 12, it.dark);
    pixels(g, it.rows, it.pal, 4, 4);
  });
}

const iconUrls = new Map<number, string>();
/** Power-up icons for the HUD (as image URLs). */
export function itemIconUrl(item: number): string {
  let u = iconUrls.get(item);
  if (!u) iconUrls.set(item, (u = itemSprite(item).toDataURL()));
  return u;
}

/* ---------- Players: little helmeted blasters ---------- */

const HEAD = ['.....kkkkkk.....', '....kllcccck....', '...klccccccck...', '...kcccccccdk...'];
const FRONT = [
  ...HEAD,
  '...kckkkkkkck...',
  '...kcvwwvvvck...',
  '...kcvvvvvvck...',
  '...kckkkkkkdk...',
  '....kccccddk....',
  '....kddddddk....',
  '..kckcccccckck..',
  '..kckccyycdkck..',
  '..kwkddddddkwk..',
];
const BACK = [
  ...HEAD,
  '...kcccccccdk...',
  '...kcccccccdk...',
  '...kdcccccddk...',
  '...kddddddddk...',
  '....kddddddk....',
  '..kckcccccckck..',
  '..kckddddddkck..',
  '..kwkddddddkwk..',
];
const SIDE = [
  ...HEAD,
  '..kkkkkkcccdk...',
  '.kvwwvvkcccdk...',
  '.kvvvvvkcccdk...',
  '..kkkkkkcccdk...',
  '....kccccddk....',
  '....kddddddk....',
  '....kcckcccdk...',
  '....kcwkcyydk...',
  '....kkkkddddk...',
];
const FEET_FRONT = [
  ['....kdd..ddk....', '...kkkk..kkkk...'],
  ['...kkkk..ddk....', '.........kkkk...'],
  ['....kdd..kkkk...', '...kkkk.........'],
];
const FEET_SIDE = [
  ['....kdd..ddk....', '..kkkk..kkkk....'],
  ['...kdk....kdk...', '..kkkk....kkkk..'],
  ['.....kdddk......', '....kkkkk.......'],
];
const mirror = (rows: string[]) => rows.map((r) => [...r].reverse().join(''));

/**
 * A player facing `face` (1 up, 2 right, 3 down, 4 left), walking frame 0-2. `flash` draws the
 * whole suit white (used when they're knocked out).
 */
export function playerSprite(slot: number, face: number, frame: number, flash = false): HTMLCanvasElement {
  const f = ((frame % 3) + 3) % 3;
  return sprite(`p${slot % COLOURS.length}.${face}.${f}.${+flash}`, (g) => {
    const col = COLOURS[slot % COLOURS.length];
    const side = face === 2 || face === 4;
    let rows = [...(face === 1 ? BACK : side ? SIDE : FRONT), ...(side ? FEET_SIDE : FEET_FRONT)[f], '................'];
    if (face === 2) rows = mirror(rows);
    const pal: Record<string, string> = flash
      ? { k: '#ffffff', c: '#ffffff', d: '#ffe0a0', l: '#ffffff', v: '#ffd060', w: '#ffffff', y: '#ffffff' }
      : { k: '#15151f', c: col.main, d: col.dark, l: col.light, v: '#1d2b53', w: '#cfe9ff', y: '#ffd23f' };
    // Soft shadow under the feet.
    if (!flash) rect(g, 4, 14, 8, 2, 'rgba(0,0,0,0.25)');
    pixels(g, rows, pal);
  });
}
