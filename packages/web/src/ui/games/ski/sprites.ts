/**
 * MOL Ski pixel art: all original, drawn in code. Each sprite is built once into a small offscreen canvas
 * (cached), then blitted at whole-pixel positions onto the low-res game canvas, which is scaled up crisply.
 */
import { HEADING_DEG, TRICKS, type Npc, type ObstacleKind, type Skier } from './engine.ts';

export interface Sprite {
  c: HTMLCanvasElement;
  /** Anchor (ground point) inside the sprite. */
  ax: number;
  ay: number;
  w: number;
  h: number;
}

type Pal = Record<string, string>;

const cache = new Map<string, Sprite>();

function cached(key: string, make: () => Sprite): Sprite {
  let s = cache.get(key);
  if (!s) {
    s = make();
    cache.set(key, s);
  }
  return s;
}

function newCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return [c, c.getContext('2d')!];
}

function paint(ctx: CanvasRenderingContext2D, rows: string[], pal: Pal, ox = 0, oy = 0, flip = false) {
  const w = Math.max(...rows.map((r) => r.length));
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const col = pal[row[x]];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(ox + (flip ? w - 1 - x : x), oy + y, 1, 1);
    }
  });
}

/** Sprite from string art, anchored at the bottom centre. */
function art(rows: string[], pal: Pal, flip = false): Sprite {
  const w = Math.max(...rows.map((r) => r.length));
  const h = rows.length;
  const [c, ctx] = newCanvas(w, h);
  paint(ctx, rows, pal, 0, 0, flip);
  return { c, ax: Math.floor(w / 2), ay: h - 1, w, h };
}

// ---------- scenery ----------

const SNOW = '#ffffff';
const SHADE = '#dbe6f2';
const SHADE2 = '#b9cce0';

const TREE_PAL: Pal = { D: '#0d4420', G: '#1c6630', g: '#2c8a43', l: '#4daa5a', s: SNOW, e: SHADE, t: '#6b4423', k: '#3b2412' };

/** A snowy pine, built from a mask so the outline and the snow caps follow the shape at any size. */
function pineRows(w: number, h: number, tiers: number): string[] {
  const trunkH = Math.max(2, Math.round(h * 0.13));
  const canopyH = h - trunkH - 1;
  const cx = (w - 1) / 2;
  const tierH = canopyH / tiers;
  const inside = (x: number, y: number) => {
    if (y < 0 || y >= canopyH || x < 0 || x >= w) return false;
    const tier = Math.min(tiers - 1, Math.floor(y / tierH));
    const p = (y - tier * tierH + 1) / tierH;
    const maxHalf = cx * (0.4 + (0.6 * (tier + 1)) / tiers);
    const half = tier === 0 ? maxHalf * p : maxHalf * (0.45 + 0.55 * p);
    return Math.abs(x - cx) <= half + 0.25;
  };
  const rows: string[] = [];
  for (let y = 0; y < canopyH; y++) {
    const tier = Math.min(tiers - 1, Math.floor(y / tierH));
    const top = y - Math.ceil(tier * tierH);
    let row = '';
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) row += '.';
      else if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y + 1) || !inside(x, y - 1)) row += top <= 0 && inside(x, y + 1) ? 's' : 'D';
      else if (top <= 1 && (top === 0 || (x * 7 + tier * 3) % 4 !== 0)) row += 's';
      else if (x < cx - 1 && (x + y) % 5 === 0) row += 'l';
      else row += x > cx + 1 ? 'G' : 'g';
    }
    rows.push(row);
  }
  const tw = w >= 15 ? 2 : 1;
  for (let y = 0; y < trunkH; y++) {
    let row = '';
    for (let x = 0; x < w; x++) row += Math.abs(x - cx) <= tw - 0.5 ? (x > cx ? 'k' : 't') : '.';
    rows.push(row);
  }
  let base = '';
  for (let x = 0; x < w; x++) base += Math.abs(x - cx) <= cx * 0.6 ? 'e' : '.';
  rows.push(base);
  return rows;
}

const DEAD = [
  '..k.....k....',
  '...k...k...k.',
  'k..k..k...k..',
  '.k.kk.k..k...',
  '..k.kkk.k....',
  '...k.kkk.....',
  '....kkkk..kk.',
  '.kk..ktk.k...',
  '...k.ktkk....',
  '....kktk.....',
  '.....ktk.....',
  '.....ktk.....',
  '.....ktks....',
  '.....ktk.....',
  '.....ktkk....',
  '....kkttk....',
  '...kttttkk...',
  '..eeeeeeeee..',
];

const ROCK = [
  '.....dddd.......',
  '...ddssssdd.....',
  '..dssssssshdd...',
  '.dhhssshhhgggd..',
  '.dhgggghhggggGd.',
  'dhggggggggggGGd.',
  'dgggGgggggGGGGGd',
  '.dGGGGGGGGGGGGd.',
  '..eeeeeeeeeeee..',
];
const ROCK_PAL: Pal = { d: '#3c3c48', G: '#5f6070', g: '#8e909e', h: '#b9bcc8', s: SNOW, e: SHADE };

const STUMP = [
  '...ssss.....',
  '.kkyyssyykk.',
  'kyyrrrrrryyk',
  'kyrryyyyrryk',
  'ktyrrrrrrytk',
  'kTtyyyyyytTk',
  'kTTttttttTTk',
  '.kkkkkkkkkk.',
  '..eeeeeeee..',
];
const STUMP_PAL: Pal = { k: '#3b2410', t: '#7a4b22', T: '#5a3518', y: '#d9a25f', r: '#a06a32', s: SNOW, e: SHADE };

const MOGUL = [
  '......eeeeee......',
  '...eessssssssee...',
  '.esssssssssssseee.',
  'essssssssssseeeeff',
  '.eeeeeeeeeeeefff..',
  '...ffffffffff.....',
];
const MOGUL_PAL: Pal = { s: SNOW, e: SHADE, f: SHADE2 };

function rampRows(): string[] {
  const rows: string[] = [];
  const w = 22;
  for (let y = 0; y < 8; y++) {
    const inset = Math.max(0, 4 - Math.floor(y / 1.6));
    let row = '';
    for (let x = 0; x < w; x++) {
      if (x < inset || x >= w - inset) row += '.';
      else if (x === inset || x === w - inset - 1) row += 'e';
      else if (y < 6) row += x > w - inset - 4 ? 'e' : 's';
      else row += ((x >> 1) + y) % 2 ? 'y' : 'k';
    }
    rows.push(row);
  }
  rows.push('.' + 'b'.repeat(w - 2) + '.');
  rows.push('..' + 'f'.repeat(w - 4) + '..');
  return rows;
}
const RAMP_PAL: Pal = { s: SNOW, e: SHADE2, y: '#f5c400', k: '#222222', b: '#8a5a2b', f: SHADE };

function signRows(): string[] {
  const rows: string[] = [];
  for (let r = 0; r < 11; r++) {
    const half = r <= 5 ? r : 10 - r;
    let row = '';
    for (let x = 0; x < 11; x++) {
      const d = Math.abs(x - 5);
      if (d > half) row += '.';
      else if (d === half) row += 'k';
      else if (x === 5 && ((r >= 2 && r <= 5) || r === 7)) row += 'k';
      else row += 'o';
    }
    rows.push(row);
  }
  for (let r = 0; r < 5; r++) rows.push('.....g.....');
  rows.push('...eeeee...');
  return rows;
}
const SIGN_PAL: Pal = { k: '#222222', o: '#ff9a1f', g: '#77777f', e: SHADE };

const MARKER = ['...kooo', '...kooooo', '...kooo', '...k', '...k', '...k', '...k', '...k', '...k', '...k', '..eee'];
const MARKER_PAL: Pal = { k: '#555555', o: '#ff6a00', e: SHADE };

export function obstacleSprite(kind: ObstacleKind): Sprite {
  return cached(`o:${kind}`, () => {
    switch (kind) {
      case 'tree-s':
        return art(pineRows(11, 16, 2), TREE_PAL);
      case 'tree-m':
        return art(pineRows(15, 23, 3), TREE_PAL);
      case 'tree-l':
        return art(pineRows(21, 32, 4), TREE_PAL);
      case 'dead':
        return art(DEAD, { k: '#3d2614', t: '#7a5230', s: SNOW, e: SHADE });
      case 'rock':
        return art(ROCK, ROCK_PAL);
      case 'stump':
        return art(STUMP, STUMP_PAL);
      case 'mogul':
        return art(MOGUL, MOGUL_PAL);
      case 'ramp':
        return art(rampRows(), RAMP_PAL);
      case 'sign':
        return art(signRows(), SIGN_PAL);
      case 'marker': {
        const s = art(MARKER, MARKER_PAL);
        s.ax = 3;
        return s;
      }
    }
  });
}

export function gateSprite(color: 'blue' | 'red'): Sprite {
  return cached(`g:${color}`, () => {
    const rows = ['.....kCC....', '.....kccCC..', '.....kcccccC', '.....kccccC.', '.....kcccC..', '.....kcC....', '.....k......'];
    for (let i = 0; i < 11; i++) rows.push('.....k......');
    rows.push('...eeeee....');
    const pal: Pal = color === 'blue' ? { k: '#444', c: '#2a63d8', C: '#173e93', e: SHADE } : { k: '#444', c: '#e02c2c', C: '#8f1717', e: SHADE };
    const s = art(rows, pal);
    s.ax = 5;
    return s;
  });
}

// ---------- skiers ----------

const SKIER_PALS: Pal[] = [
  { y: '#f5c400', w: '#ffffff', k: '#1a1a1a', s: '#f0c090', r: '#d62828', R: '#9b1b1b', b: '#24407a', B: '#162a52', g: '#8a8a8a', n: '#202020' },
  { y: '#8e44ad', w: '#ffffff', k: '#1a1a1a', s: '#e8b48a', r: '#2e9e4f', R: '#1d6b34', b: '#333333', B: '#1a1a1a', g: '#8a8a8a', n: '#1d4fa8' },
  { y: '#e83e8c', w: '#ffffff', k: '#1a1a1a', s: '#c98e67', r: '#2b8fd6', R: '#1a5f94', b: '#5b3a1a', B: '#3a240f', g: '#8a8a8a', n: '#c62828' },
  { y: '#ff7f11', w: '#ffffff', k: '#1a1a1a', s: '#f0c090', r: '#7b4fd1', R: '#4f2f94', b: '#2d2d2d', B: '#151515', g: '#8a8a8a', n: '#e0457b' },
  { y: '#2b8fd6', w: '#ffffff', k: '#1a1a1a', s: '#e8b48a', r: '#f5c400', R: '#b38f00', b: '#1d3d6b', B: '#10233f', g: '#8a8a8a', n: '#d62828' },
  { y: '#d62828', w: '#ffffff', k: '#1a1a1a', s: '#8d5a3b', r: '#14a39a', R: '#0b6e68', b: '#333333', B: '#1a1a1a', g: '#8a8a8a', n: '#f5c400' },
  { y: '#2e9e4f', w: '#ffffff', k: '#1a1a1a', s: '#f0c090', r: '#ff7f11', R: '#b35500', b: '#3b2a5c', B: '#241838', g: '#8a8a8a', n: '#1d4fa8' },
  { y: '#ffffff', w: '#d62828', k: '#1a1a1a', s: '#c98e67', r: '#1c1c3c', R: '#0d0d22', b: '#8a8a8a', B: '#5a5a5a', g: '#8a8a8a', n: '#ff7f11' },
  { y: '#f5c400', w: '#1a1a1a', k: '#1a1a1a', s: '#e8b48a', r: '#e83e8c', R: '#a3205d', b: '#24407a', B: '#162a52', g: '#8a8a8a', n: '#2e9e4f' },
  { y: '#7b4fd1', w: '#f5c400', k: '#1a1a1a', s: '#f0c090', r: '#8fd14f', R: '#5b8f2a', b: '#2d2d2d', B: '#151515', g: '#8a8a8a', n: '#7b4fd1' },
  { y: '#14a39a', w: '#ffffff', k: '#1a1a1a', s: '#8d5a3b', r: '#c0392b', R: '#7f2219', b: '#4a4a4a', B: '#2a2a2a', g: '#8a8a8a', n: '#14a39a' },
  { y: '#1c1c3c', w: '#ff7f11', k: '#1a1a1a', s: '#e8b48a', r: '#e6e6e6', R: '#a8a8a8', b: '#1c1c3c', B: '#0d0d22', g: '#8a8a8a', n: '#e83e8c' },
];

/** How many skier outfits there are (0 is the player's own). */
export const SKIER_PALETTES = SKIER_PALS.length;

type BodyName = 'front' | 'back' | 'quarter' | 'side' | 'tuck' | 'air';

/** Right-facing bodies, with the two feet (where the skis go). */
const BODIES: Record<BodyName, { rows: string[]; feet: [number, number][] }> = {
  front: {
    rows: [
      '.....ww.....',
      '....yyyy....',
      '...yyyyyy...',
      '...kkkkkk...',
      '...ssssss...',
      '....ssss....',
      '...rrrrrr...',
      '..rrrrrrrr..',
      '.rrrrrrrrrr.',
      '.rRrrrrrrRr.',
      '.kk.rrrr.kk.',
      '.g..bbbb..g.',
      '.g.bbbbbb.g.',
      '.g.bb..bb.g.',
      'g..bB..Bb..g',
      '...kk..kk...',
    ],
    feet: [
      [3.5, 15],
      [7.5, 15],
    ],
  },
  back: {
    rows: [
      '.....ww.....',
      '....yyyy....',
      '...yyyyyy...',
      '...yyyyyy...',
      '...kkkkkk...',
      '....ssss....',
      '...rrrrrr...',
      '..rrrrrrrr..',
      '.rrrrrrrrrr.',
      '.rRrrrrrrRr.',
      '.kk.rRRr.kk.',
      '.g..bbbb..g.',
      '.g.bbbbbb.g.',
      '.g.bb..bb.g.',
      'g..bB..Bb..g',
      '...kk..kk...',
    ],
    feet: [
      [3.5, 15],
      [7.5, 15],
    ],
  },
  quarter: {
    rows: [
      '....ww......',
      '....yyyy....',
      '...yyyyyy...',
      '....kkkkk...',
      '...ssssss...',
      '....ssss....',
      '...rrrrrr...',
      '..rrrrrrrr..',
      '..rrrrrrrrr.',
      '..Rrrrrrrkk.',
      '..kkrrrrr.g.',
      '..g.bbbb..g.',
      '.g..bbbbb..g',
      '.g..bb.bb..g',
      'g...bB.Bb...',
      '....kk.kk...',
    ],
    feet: [
      [4.5, 15],
      [7.5, 14.5],
    ],
  },
  side: {
    rows: [
      '...ww.......',
      '...yyyy.....',
      '..yyyyyy....',
      '..yyykkk....',
      '...sssss....',
      '....sss.....',
      '...rrrr.....',
      '..rrrrrr....',
      '..rrrrrrr...',
      '..rrrrrkkg..',
      '..Rrrrr..g..',
      '...bbbb...g.',
      '...bbbbb..g.',
      '....bbbb..g.',
      '....bBBb..g.',
      '....kkkk....',
    ],
    feet: [
      [5.5, 15],
      [6, 14],
    ],
  },
  tuck: {
    rows: [
      '.....ww.....',
      '....yyyy....',
      '...yyyyyy...',
      '...kkkkkk...',
      '..rssssssr..',
      '.rrrrrrrrrr.',
      'grrRrrrrRrrg',
      '.gkkbbbbkkg.',
      '..bbbbbbbb..',
      '..bB....Bb..',
      '..kk....kk..',
    ],
    feet: [
      [2.5, 10],
      [8.5, 10],
    ],
  },
  air: {
    rows: [
      'g....ww....g',
      '.k..yyyy..k.',
      '.r.yyyyyy.r.',
      '.r.kkkkkk.r.',
      '..rssssssr..',
      '...rssssr...',
      '...rrrrrr...',
      '..rrrrrrrr..',
      '..rRrrrrRr..',
      '...rrrrrr...',
      '...bbbbbb...',
      '...bb..bb...',
      '...bB..Bb...',
      '...kk..kk...',
    ],
    feet: [
      [3.5, 13],
      [7.5, 13],
    ],
  },
};

const FALLEN = [
  '...........n.....n....',
  '............n...n.....',
  '.............n.n......',
  '..............n.......',
  '.............n.n......',
  '..yyy.......kn..nk....',
  '.yyyyyrrrrrrbbbbbk....',
  '.wkkssrrrrRrbbbBb.....',
  '..yyssrrrrrr.kk.......',
  '...g...kk......g......',
  '....g........g........',
];

const FRAME = 34;
const FOOT_X = 17;
const FOOT_Y = 27;

export interface SkierPose {
  body: BodyName | 'fallen';
  flip: boolean;
  /** Angle of each ski in degrees (0 = pointing downhill, 90 = right). */
  skis: [number, number];
  board?: boolean;
}

function drawSki(ctx: CanvasRenderingContext2D, fx: number, fy: number, deg: number, len: number, thick: number) {
  const a = (deg * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = Math.cos(a) * 0.7;
  const cx = fx + dx * 1.5;
  const cy = fy + dy * 1.5;
  for (let i = -len / 2; i <= len / 2; i += 0.5) {
    const x = Math.round(cx + dx * i - 0.5);
    const y = Math.round(cy + dy * i);
    ctx.fillRect(x, y, thick, thick === 1 ? 1 : 2);
  }
}

export function poseSprite(pose: SkierPose, palette = 0): Sprite {
  const pal = SKIER_PALS[palette % SKIER_PALS.length];
  const key = `s:${pose.body}:${pose.flip ? 1 : 0}:${pose.skis.join(',')}:${pose.board ? 1 : 0}:${palette}`;
  return cached(key, () => {
    if (pose.body === 'fallen') return art(FALLEN, pal, pose.flip);
    const [c, ctx] = newCanvas(FRAME, FRAME);
    const body = BODIES[pose.body];
    const bw = Math.max(...body.rows.map((r) => r.length));
    const feet = body.feet.map(([x, y]) => [pose.flip ? bw - 1 - x : x, y] as [number, number]);
    const ax = (feet[0][0] + feet[1][0]) / 2;
    const ay = Math.max(feet[0][1], feet[1][1]);
    const ox = Math.round(FOOT_X - ax);
    const oy = Math.round(FOOT_Y - ay);
    ctx.fillStyle = pal.n;
    if (pose.board) drawSki(ctx, FOOT_X, FOOT_Y, pose.skis[0], 14, 2);
    else for (let i = 0; i < 2; i++) drawSki(ctx, ox + feet[i][0] + 0.5, oy + feet[i][1], pose.skis[i], 15, 1);
    paint(ctx, body.rows, pal, ox, oy, pose.flip);
    return { c, ax: FOOT_X, ay: FOOT_Y, w: FRAME, h: FRAME };
  });
}

function bodyFor(deg: number): { body: BodyName; flip: boolean } {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  const m = Math.abs(a);
  const body: BodyName = m < 15 ? 'front' : m < 65 ? 'quarter' : m < 115 ? 'side' : 'back';
  return { body, flip: a < 0 };
}

const headingDeg = (h: number) => Math.sign(h) * HEADING_DEG[Math.min(4, Math.abs(h))];

/** The pose of a skier at game time t. */
export function skierPose(s: Skier, t: number): SkierPose {
  const deg = headingDeg(s.heading);
  if (t < s.crashedUntil) return { body: 'fallen', flip: s.side < 0, skis: [0, 0] };
  if (s.air > 0) {
    const tr = TRICKS[s.trick];
    if ((s.trick === 1 || s.trick === 2) && tr) {
      const turn = (1 - s.trickMs / tr.ms) * 360 * (s.trick === 1 ? -1 : 1);
      const spin = Math.round((deg + turn) / 22.5) * 22.5;
      return { ...bodyFor(spin), skis: [spin, spin] };
    }
    if (s.trick === 3) return { body: 'tuck', flip: s.heading < 0, skis: [deg - 35, deg + 35] };
    if (s.trick === 4) return { body: 'air', flip: s.heading < 0, skis: [deg + 50, deg - 50] };
    if (s.airTotal > 250) return { body: 'air', flip: s.heading < 0, skis: [deg, deg] };
  }
  if (s.tuck) return { body: 'tuck', flip: false, skis: [0, 0] };
  const m = Math.abs(s.heading);
  return { body: m === 0 ? 'front' : m <= 2 ? 'quarter' : 'side', flip: s.heading < 0, skis: [deg, deg] };
}

export function skierSprite(s: Skier, t: number, palette = 0): Sprite {
  return poseSprite(skierPose(s, t), palette);
}

export function npcSprite(n: Npc, t: number): Sprite {
  const pal = n.palette + 1;
  const deg = headingDeg(n.heading);
  if (t < n.downUntil) return poseSprite({ body: 'fallen', flip: n.heading < 0, skis: [0, 0] }, pal);
  if (n.kind === 'board') return poseSprite({ body: 'side', flip: n.heading < 0, skis: [deg, deg], board: true }, pal);
  const m = Math.abs(n.heading);
  return poseSprite({ body: m === 0 ? 'front' : m <= 2 ? 'quarter' : 'side', flip: n.heading < 0, skis: [deg, deg] }, pal);
}

// ---------- the snow beast (original design: a shaggy, horned snow creature with blue shading) ----------

const BEAST_PAL: Pal = { w: '#ffffff', l: '#d7e6f7', b: '#9bbbe3', d: '#3b5f96', y: '#ffd84a', k: '#1a1a2e', c: '#efe6c8', C: '#bfb08a', m: '#6b1f3a', t: '#ffffff' };

const BEAST_HEAD = [
  '....Cc..........cC....',
  '....cc..........cc....',
  '.....cc.dddddd.cc.....',
  '......cdwwwwwwdc......',
  '.....dwwwwwwwwwwd.....',
  '....dwwwwwwwwwwwwd....',
  '....dwyykwwwwkyywd....',
  '....dlwwwwwwwwwwld....',
  '....dlwmtmtmtmtmld....',
  '...dllwmmmmmmmmwlld...',
];

const BEAST_FRAMES: Record<'run1' | 'run2' | 'grab', string[]> = {
  run1: [
    ...BEAST_HEAD,
    '..dlwlwwwwwwwwwwlwld..',
    '.dlwwlwwwwwwwwwwlwwld.',
    'dlwwdlwwwbwwbwwwldwwld',
    'dwwd.lwwwwbbwwwwl.dwwd',
    '.kk..lwwwwwwwwwwl..kk.',
    '.....dlwwwwwwwwld.....',
    '.....dlwwwbbwwwld.....',
    '......dwwwd.dwwwd.....',
    '.....dwwwd...dwwwd....',
    '....dwwwd.....dlwwd...',
    '....kkkkk.....kkkkk...',
  ],
  run2: [
    ...BEAST_HEAD,
    '..dlwlwwwwwwwwwwlwld..',
    'dlwwdlwwwwwwwwwwldwwld',
    'dwwd.lwwwbwwbwwwl.dwwd',
    '.kk..lwwwwbbwwwwl..kk.',
    '.....lwwwwwwwwwwl.....',
    '.....dlwwwwwwwwld.....',
    '.....dlwwwbbwwwld.....',
    '......dwwwd.dwwwd.....',
    '......dwwwd.dwwwd.....',
    '.....dlwwd...dwwwd....',
    '.....kkkkk...kkkkk....',
  ],
  grab: [
    'kk..Cc..........cC..kk',
    'dwd.cc..........cc.dwd',
    'dwwd.cc.dddddd.cc.dwwd',
    '.dwwd.cdwwwwwwdc.dwwd.',
    '..dwwdwwwwwwwwwwdwwd..',
    '...dlwwwwwwwwwwwwld...',
    '....dwyykwwwwkyywd....',
    '....dlwwwwwwwwwwld....',
    '....dlmmmmmmmmmmld....',
    '...dllmtmtmtmtmmlld...',
    '...dlwmmmmmmmmmmwld...',
    '...dlwwwwwwwwwwwwld...',
    '....lwwwbwwbwwwwwl....',
    '....lwwwwbbwwwwwwl....',
    '....dlwwwwwwwwwwld....',
    '.....dlwwwbbwwwld.....',
    '......dwwwd.dwwwd.....',
    '.....dwwwd...dwwwd....',
    '....kkkkk.....kkkkk...',
  ],
};

export function beastSprite(frame: 'run1' | 'run2' | 'grab', flip = false): Sprite {
  return cached(`b:${frame}:${flip ? 1 : 0}`, () => art(BEAST_FRAMES[frame], BEAST_PAL, flip));
}

export function drawSprite(ctx: CanvasRenderingContext2D, s: Sprite, x: number, y: number): void {
  ctx.drawImage(s.c, Math.round(x) - s.ax, Math.round(y) - s.ay);
}
