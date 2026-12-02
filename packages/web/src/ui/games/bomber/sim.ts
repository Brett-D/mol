/**
 * Bomber Arena: the pure, deterministic simulation. No DOM, no clocks and no Math.random: everything
 * comes from the match seed and the players' inputs, so the host's world can be checked in tests and
 * the same movement code can run on clients for prediction.
 *
 * Positions are integers in "units": a tile is SUB units wide, and a player's position is the centre
 * of their body. The tile a player "stands on" is the one containing that centre.
 */

export const W = 15;
export const H = 13;
export const SUB = 60;
export const HALF = SUB / 2;
export const TICK_HZ = 20;
export const TICK_MS = 1000 / TICK_HZ;

/** Bomb fuse (2.5 s), how long flames stay, and the round timings, all in ticks. */
export const FUSE = 50;
export const FLAME_T = 10;
export const COUNT_T = 60;
export const ROUND_T = 2400;
export const SHRINK_EVERY = 5;
export const END_GRACE = 15;
export const OVER_T = 80;
export const WIN_ROUNDS = 3;

/** Units per tick at each speed level (all below HALF, so nobody can skip a tile). */
export const SPEEDS = [8, 10, 12, 14, 16];
export const MAX_BOMBS = 8;
export const MAX_RANGE = 8;
export const MAX_SPEED = SPEEDS.length - 1;
const START_BOMBS = 1;
const START_RANGE = 2;

export const T_FLOOR = 0;
export const T_PILLAR = 1;
export const T_SOFT = 2;
/** Walls dropped by the shrinking arena (sudden death). */
export const T_WALL = 3;

export const I_NONE = 0;
export const I_BOMB = 1;
export const I_FIRE = 2;
export const I_SPEED = 3;

export const PH_COUNT = 0;
export const PH_PLAY = 1;
export const PH_OVER = 2;
export const PH_DONE = 3;

/** Directions: 0 none, 1 up, 2 right, 3 down, 4 left. */
export const DIRS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
/** Flame connection bits: one per direction, plus the centre of an explosion. */
export const dirBit = (d: number) => 1 << (d - 1);
export const F_CENTER = 16;
const opposite = (d: number) => ((d + 1) % 4) + 1;

/** Start tiles by player index (the first two face each other across the arena). */
export const STARTS: readonly (readonly [number, number])[] = [
  [1, 1],
  [W - 2, H - 2],
  [W - 2, 1],
  [1, H - 2],
];

export interface Player {
  x: number;
  y: number;
  alive: boolean;
  /** Not heard from for a while: stands still and can't drop bombs (but can still be hit). */
  dc: boolean;
  /** Gone for good (left the match). */
  out: boolean;
  bombs: number;
  range: number;
  speed: number;
  /** Direction faced (1-4). */
  face: number;
  moving: boolean;
  wins: number;
  /** The last bomb-press counter seen from this player's input. */
  bc: number;
}

export interface Bomb {
  i: number;
  fuse: number;
  range: number;
  owner: number;
}

export interface Input {
  /** Direction held (0-4). */
  d: number;
  /** Bomb presses so far: a bomb is dropped whenever this changes. */
  b: number;
}

export interface World {
  seed: number;
  n: number;
  round: number;
  tick: number;
  phase: number;
  /** Ticks since the phase began. */
  timer: number;
  tiles: number[];
  items: number[];
  /** Power-ups hidden under soft blocks (host only; revealed when a block is destroyed). */
  hidden: number[];
  /** Ticks left on each tile's flame. */
  flame: number[];
  fbits: number[];
  bombs: Bomb[];
  players: Player[];
  /** How many tiles the arena has shrunk by. */
  shrink: number;
  /** Ticks left before the round is decided once one or no players are left (-1: not yet). */
  grace: number;
  /** The last round's result: a player index, -2 for a draw, -1 while undecided. */
  winner: number;
  /** Tiles whose block or item changed (the host drains this to build snapshots). */
  chg: number[];
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each round gets its own layout from the match seed. */
export function roundSeed(seed: number, round: number): number {
  let h = (seed ^ Math.imul(round, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0 || 1;
}

export const idx = (x: number, y: number) => y * W + x;
export const tileOf = (u: number) => Math.floor(u / SUB);
export const standIdx = (p: { x: number; y: number }) => idx(tileOf(p.x), tileOf(p.y));
export const centre = (t: number) => t * SUB + HALF;

/** The start areas (a corner and its two neighbours) never get soft blocks. */
export function isStartArea(x: number, y: number): boolean {
  return STARTS.some(([sx, sy]) => Math.abs(x - sx) + Math.abs(y - sy) <= 1);
}

export const isPillarSpot = (x: number, y: number) => x === 0 || y === 0 || x === W - 1 || y === H - 1 || (x % 2 === 0 && y % 2 === 0);

const SOFT_CHANCE = 0.7;
const HIDDEN_ITEMS: [number, number][] = [
  [I_BOMB, 8],
  [I_FIRE, 8],
  [I_SPEED, 5],
];

export function genMap(seed: number): { tiles: number[]; hidden: number[] } {
  const rng = mulberry32(seed);
  const tiles: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (isPillarSpot(x, y)) tiles.push(T_PILLAR);
      else if (isStartArea(x, y)) tiles.push(T_FLOOR);
      else tiles.push(rng() < SOFT_CHANCE ? T_SOFT : T_FLOOR);
    }
  }
  const soft = tiles.flatMap((t, i) => (t === T_SOFT ? [i] : []));
  for (let i = soft.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [soft[i], soft[j]] = [soft[j], soft[i]];
  }
  const hidden = tiles.map(() => I_NONE);
  let k = 0;
  for (const [item, count] of HIDDEN_ITEMS) for (let c = 0; c < count && k < soft.length; c++) hidden[soft[k++]] = item;
  return { tiles, hidden };
}

/** Sudden death fills the arena in a spiral from the outside in (pillars are skipped). */
export const SPIRAL: readonly number[] = (() => {
  const out: number[] = [];
  let x0 = 1;
  let y0 = 1;
  let x1 = W - 2;
  let y1 = H - 2;
  const add = (x: number, y: number) => {
    if (!isPillarSpot(x, y)) out.push(idx(x, y));
  };
  while (x0 <= x1 && y0 <= y1) {
    for (let x = x0; x <= x1; x++) add(x, y0);
    for (let y = y0 + 1; y <= y1; y++) add(x1, y);
    if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) add(x, y1);
    if (x1 > x0) for (let y = y1 - 1; y > y0; y--) add(x0, y);
    x0++;
    y0++;
    x1--;
    y1--;
  }
  return out;
})();

function newPlayer(): Player {
  return { x: 0, y: 0, alive: false, dc: false, out: false, bombs: START_BOMBS, range: START_RANGE, speed: 0, face: 3, moving: false, wins: 0, bc: 0 };
}

export function newMatch(seed: number, n: number): World {
  const w: World = {
    seed,
    n,
    round: 1,
    tick: 0,
    phase: PH_COUNT,
    timer: 0,
    tiles: [],
    items: [],
    hidden: [],
    flame: [],
    fbits: [],
    bombs: [],
    players: Array.from({ length: n }, newPlayer),
    shrink: 0,
    grace: -1,
    winner: -1,
    chg: [],
  };
  startRound(w);
  return w;
}

/** Lays out the arena for `w.round` and puts everyone (still in the match) back in their corners. */
export function startRound(w: World): void {
  const { tiles, hidden } = genMap(roundSeed(w.seed, w.round));
  w.tiles = tiles;
  w.hidden = hidden;
  w.items = tiles.map(() => I_NONE);
  w.flame = tiles.map(() => 0);
  w.fbits = tiles.map(() => 0);
  w.bombs = [];
  w.phase = PH_COUNT;
  w.timer = 0;
  w.shrink = 0;
  w.grace = -1;
  w.winner = -1;
  w.chg = [];
  w.players.forEach((p, i) => {
    const [sx, sy] = STARTS[i % STARTS.length];
    Object.assign(p, { x: centre(sx), y: centre(sy), alive: !p.out, bombs: START_BOMBS, range: START_RANGE, speed: 0, face: 3, moving: false });
  });
}

/** A player leaves the match for good. */
export function setOut(w: World, i: number): void {
  const p = w.players[i];
  if (!p) return;
  p.out = true;
  p.alive = false;
  p.moving = false;
}

export const bombAt = (w: World, i: number) => w.bombs.find((b) => b.i === i);

/** Whether a player may walk onto tile (x, y): floor without a bomb on it. */
export function passable(w: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= W || y >= H) return false;
  const i = idx(x, y);
  return w.tiles[i] === T_FLOOR && !bombAt(w, i);
}

/**
 * Moves a player one tick in direction `dir`. You walk along a row or column once you're lined up
 * with it (you're slid into line automatically), and you're nudged round a corner when you're mostly
 * past it. Only the tile you're walking into is checked, so you can always step off a bomb.
 */
export function movePlayer(w: World, p: Player, dir: number): void {
  p.moving = false;
  if (dir < 1 || dir > 4) return;
  p.face = dir;
  const [dx, dy] = DIRS[dir];
  const horiz = dx !== 0;
  const sign = horiz ? dx : dy;
  let a = horiz ? p.x : p.y;
  let b = horiz ? p.y : p.x;
  const ca = tileOf(a);
  const cb = tileOf(b);
  const free = (along: number, cross: number) => (horiz ? passable(w, along, cross) : passable(w, cross, along));
  let rem = SPEEDS[Math.min(p.speed, MAX_SPEED)] ?? SPEEDS[0];
  const ahead = free(ca + sign, cb);
  const off = b - centre(cb);
  if (off !== 0) {
    const side = Math.sign(off);
    if (ahead) {
      const m = Math.min(rem, Math.abs(off));
      b -= side * m;
      rem -= m;
    } else if (Math.abs(off) >= SUB / 4 && free(ca + sign, cb + side) && free(ca, cb + side)) {
      // Round the corner into the next lane.
      b += side * Math.min(rem, SUB - Math.abs(off));
      rem = 0;
    }
  }
  if (rem > 0) {
    const c = centre(ca);
    let na = a + sign * rem;
    if (!ahead) na = sign > 0 ? Math.min(na, Math.max(a, c)) : Math.max(na, Math.min(a, c));
    a = na;
  }
  const nx = horiz ? a : b;
  const ny = horiz ? b : a;
  p.moving = nx !== p.x || ny !== p.y;
  p.x = nx;
  p.y = ny;
}

function setFlame(w: World, i: number, bits: number): void {
  w.flame[i] = FLAME_T;
  w.fbits[i] |= bits;
}

/** Sets off every bomb whose fuse has run out, and any bombs their flames reach (chain reactions). */
function explode(w: World): void {
  const queue = w.bombs.filter((b) => b.fuse <= 0);
  if (!queue.length) return;
  const burnt = new Set<number>();
  while (queue.length) {
    const b = queue.shift()!;
    const at = w.bombs.indexOf(b);
    if (at < 0) continue;
    w.bombs.splice(at, 1);
    setFlame(w, b.i, F_CENTER);
    const bx = b.i % W;
    const by = Math.floor(b.i / W);
    for (let d = 1; d <= 4; d++) {
      const [dx, dy] = DIRS[d];
      let prev = b.i;
      for (let k = 1; k <= b.range; k++) {
        const x = bx + dx * k;
        const y = by + dy * k;
        if (x < 0 || y < 0 || x >= W || y >= H) break;
        const i = idx(x, y);
        const t = w.tiles[i];
        if (t === T_PILLAR || t === T_WALL) break;
        w.fbits[prev] |= dirBit(d);
        setFlame(w, i, dirBit(opposite(d)));
        prev = i;
        if (t === T_SOFT) {
          burnt.add(i);
          break;
        }
        const other = bombAt(w, i);
        if (other) {
          other.fuse = 0;
          queue.push(other);
          break;
        }
        if (w.items[i] !== I_NONE) {
          w.items[i] = I_NONE;
          w.chg.push(i);
          break;
        }
      }
    }
  }
  for (const i of burnt) {
    w.tiles[i] = T_FLOOR;
    w.items[i] = w.hidden[i] ?? I_NONE;
    w.hidden[i] = I_NONE;
    w.chg.push(i);
  }
}

function pickUp(w: World, p: Player): void {
  const i = standIdx(p);
  const item = w.items[i];
  if (!item) return;
  if (item === I_BOMB) p.bombs = Math.min(MAX_BOMBS, p.bombs + 1);
  if (item === I_FIRE) p.range = Math.min(MAX_RANGE, p.range + 1);
  if (item === I_SPEED) p.speed = Math.min(MAX_SPEED, p.speed + 1);
  w.items[i] = I_NONE;
  w.chg.push(i);
}

function dropBomb(w: World, p: Player, owner: number): void {
  const i = standIdx(p);
  if (w.tiles[i] !== T_FLOOR || bombAt(w, i)) return;
  if (w.bombs.filter((b) => b.owner === owner).length >= p.bombs) return;
  w.bombs.push({ i, fuse: FUSE, range: p.range, owner });
}

function shrinkStep(w: World): void {
  const i = SPIRAL[w.shrink];
  if (i === undefined) return;
  w.shrink++;
  w.tiles[i] = T_WALL;
  w.items[i] = I_NONE;
  w.hidden[i] = I_NONE;
  w.flame[i] = 0;
  w.fbits[i] = 0;
  w.bombs = w.bombs.filter((b) => b.i !== i);
  w.chg.push(i);
}

export const activePlayers = (w: World) => w.players.filter((p) => !p.out).length;

/** Advances the world one tick. `inputs[i]` is player i's input (missing = standing still). */
export function step(w: World, inputs: (Input | undefined)[]): void {
  w.tick++;
  w.timer++;
  if (w.phase === PH_DONE) return;
  if (w.phase === PH_OVER) {
    if (w.timer < OVER_T) return;
    if (w.players.some((p) => p.wins >= WIN_ROUNDS) || activePlayers(w) < 2) {
      w.phase = PH_DONE;
      w.timer = 0;
    } else {
      w.round++;
      startRound(w);
    }
    return;
  }
  if (w.phase === PH_COUNT) {
    // Presses during the countdown don't count.
    w.players.forEach((p, i) => {
      const inp = inputs[i];
      if (inp) p.bc = inp.b;
    });
    if (w.timer >= COUNT_T) {
      w.phase = PH_PLAY;
      w.timer = 0;
    }
    return;
  }

  for (let i = 0; i < w.flame.length; i++) {
    if (w.flame[i] > 0 && --w.flame[i] === 0) w.fbits[i] = 0;
  }
  for (const b of w.bombs) b.fuse--;
  explode(w);

  w.players.forEach((p, i) => {
    const inp = inputs[i];
    if (!p.alive || p.dc) {
      p.moving = false;
      if (inp) p.bc = inp.b;
      return;
    }
    movePlayer(w, p, inp?.d ?? 0);
    pickUp(w, p);
    if (inp && inp.b !== p.bc) {
      p.bc = inp.b;
      dropBomb(w, p, i);
    }
  });

  if (w.timer >= ROUND_T && (w.timer - ROUND_T) % SHRINK_EVERY === 0) shrinkStep(w);

  for (const p of w.players) {
    if (!p.alive) continue;
    const i = standIdx(p);
    if (w.flame[i] > 0 || w.tiles[i] !== T_FLOOR) {
      p.alive = false;
      p.moving = false;
    }
  }

  const alive = w.players.flatMap((p, i) => (p.alive ? [i] : []));
  if (w.grace < 0) {
    if (alive.length <= 1) w.grace = END_GRACE;
  } else if (--w.grace <= 0) {
    if (alive.length === 1) {
      w.winner = alive[0];
      w.players[alive[0]].wins++;
    } else w.winner = -2;
    w.grace = -1;
    w.phase = PH_OVER;
    w.timer = 0;
  }
}

/** Final standings: most round wins first (players still in the match ahead of those who left). */
export function ranking(w: World): number[] {
  return w.players.map((_, i) => i).sort((a, b) => w.players[b].wins - w.players[a].wins || +w.players[a].out - +w.players[b].out || a - b);
}

/* ---------- Snapshots (host → players) ---------- */

/** Compact host state: small integers and flat arrays to keep relay messages tiny. */
export interface Snap {
  t: number;
  r: number;
  ph: number;
  pt: number;
  sh: number;
  gr: number;
  wn: number;
  /** Per player: x, y, flags, bombs, range, speed, wins, input ack. */
  p: number[][];
  /** Bombs, flat: tile, fuse, range, owner. */
  b: number[];
  /** Flames, flat: tile, ticks left, bits. */
  f: number[];
  /** Tiles changed since the last full state, flat: tile, tile*4 + item. */
  g?: number[];
  /** Full state: one hex digit (tile*4 + item) per tile. */
  G?: string;
}

const F_ALIVE = 1;
const F_DC = 2;
const F_OUT = 4;
const F_MOVING = 8;

const cell = (w: World, i: number) => w.tiles[i] * 4 + w.items[i];

export function encodeSnap(w: World, full: boolean, changed: Iterable<number> = [], acks: number[] = []): Snap {
  const s: Snap = {
    t: w.tick,
    r: w.round,
    ph: w.phase,
    pt: w.timer,
    sh: w.shrink,
    gr: w.grace,
    wn: w.winner,
    p: w.players.map((p, i) => [
      p.x,
      p.y,
      (p.alive ? F_ALIVE : 0) | (p.dc ? F_DC : 0) | (p.out ? F_OUT : 0) | (p.moving ? F_MOVING : 0) | ((p.face - 1) << 4),
      p.bombs,
      p.range,
      p.speed,
      p.wins,
      acks[i] ?? 0,
    ]),
    b: w.bombs.flatMap((b) => [b.i, b.fuse, b.range, b.owner]),
    f: w.flame.flatMap((t, i) => (t > 0 ? [i, t, w.fbits[i]] : [])),
  };
  if (full) s.G = w.tiles.map((_, i) => cell(w, i).toString(16)).join('');
  else s.g = [...new Set(changed)].sort((a, b) => a - b).flatMap((i) => [i, cell(w, i)]);
  return s;
}

const int = (v: unknown, lo: number, hi: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : lo;
  return Math.max(lo, Math.min(hi, n));
};
const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)) : []);
const TILES = W * H;

/**
 * Applies a host snapshot to a player's copy of the world. Returns the input acks per player, or null
 * if the snapshot can't be used (a partial one while we still need a full state, or a malformed one).
 */
export function applySnap(w: World, s: Snap, needFull = false): number[] | null {
  if (!s || typeof s !== 'object' || !Array.isArray(s.p)) return null;
  const round = int(s.r, 1, 1e6);
  if (typeof s.G === 'string') {
    if (!/^[0-9a-f]+$/.test(s.G) || s.G.length !== TILES) return null;
    for (let i = 0; i < TILES; i++) {
      const v = parseInt(s.G[i], 16);
      w.tiles[i] = Math.min(T_WALL, v >> 2);
      w.items[i] = v & 3;
    }
  } else {
    if (needFull) return null;
    if (round !== w.round) {
      // A new round: its layout comes from the seed, and the changes since then follow.
      const { tiles } = genMap(roundSeed(w.seed, round));
      w.tiles = tiles;
      w.items = tiles.map(() => I_NONE);
    }
    const g = nums(s.g);
    for (let k = 0; k + 1 < g.length; k += 2) {
      const i = int(g[k], 0, TILES - 1);
      const v = int(g[k + 1], 0, 15);
      w.tiles[i] = Math.min(T_WALL, v >> 2);
      w.items[i] = v & 3;
    }
  }
  w.hidden = w.tiles.map(() => I_NONE);
  w.tick = int(s.t, 0, 1e9);
  w.round = round;
  w.phase = int(s.ph, PH_COUNT, PH_DONE);
  w.timer = int(s.pt, 0, 1e9);
  w.shrink = int(s.sh, 0, SPIRAL.length);
  w.grace = int(s.gr, -1, END_GRACE);
  w.winner = int(s.wn, -2, w.n - 1);
  const acks: number[] = [];
  w.players.forEach((p, i) => {
    const a = nums(s.p[i]);
    if (a.length < 8) return;
    const fl = int(a[2], 0, 255);
    p.x = int(a[0], 0, W * SUB - 1);
    p.y = int(a[1], 0, H * SUB - 1);
    p.alive = !!(fl & F_ALIVE);
    p.dc = !!(fl & F_DC);
    p.out = !!(fl & F_OUT);
    p.moving = !!(fl & F_MOVING);
    p.face = ((fl >> 4) & 3) + 1;
    p.bombs = int(a[3], 1, MAX_BOMBS);
    p.range = int(a[4], 1, MAX_RANGE);
    p.speed = int(a[5], 0, MAX_SPEED);
    p.wins = int(a[6], 0, 99);
    acks[i] = int(a[7], 0, 1e9);
  });
  const b = nums(s.b);
  w.bombs = [];
  for (let k = 0; k + 3 < b.length; k += 4) {
    w.bombs.push({ i: int(b[k], 0, TILES - 1), fuse: int(b[k + 1], 0, FUSE), range: int(b[k + 2], 1, MAX_RANGE), owner: int(b[k + 3], 0, w.n - 1) });
  }
  w.flame = w.tiles.map(() => 0);
  w.fbits = w.tiles.map(() => 0);
  const f = nums(s.f);
  for (let k = 0; k + 2 < f.length; k += 3) {
    const i = int(f[k], 0, TILES - 1);
    w.flame[i] = int(f[k + 1], 0, FLAME_T);
    w.fbits[i] = int(f[k + 2], 0, 31);
  }
  w.chg = [];
  return acks;
}
