/**
 * Bomber Arena / Bomber Royale: the pure, deterministic simulation, shared by the web client (Bomber
 * Arena's host, and prediction on every client) and the server (Bomber Royale). No DOM, no clocks and
 * no Math.random: everything comes from the seed, the config and the players' inputs.
 *
 * Positions are integers in "units": a tile is SUB units wide, and a player's position is the centre
 * of their body. The tile a player "stands on" is the one containing that centre.
 */

/** The classic arena (Bomber Arena, and Bomber Royale with up to 4 players). */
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

/** Start tiles by player index in the classic arena (the first two face each other). */
export const STARTS: readonly (readonly [number, number])[] = [
  [1, 1],
  [W - 2, H - 2],
  [W - 2, 1],
  [1, H - 2],
];

/** Everything that differs between Bomber Arena (chat, first to 3) and Bomber Royale (public, one round). */
export interface Cfg {
  W: number;
  H: number;
  /** Spawn tile by player index. */
  starts: readonly (readonly [number, number])[];
  /** In-game countdown before each round. */
  countT: number;
  /** Spawn protection: flames can't hurt anyone for this long after "Go". */
  protT: number;
  /** Round wins that take the match; 0 = a single round (Royale). */
  winRounds: number;
  /** Sudden death: when the arena starts closing in (ticks into the round)... */
  shrinkStart: number;
  /** ...and how: false = one tile every shrinkEvery ticks in a spiral, true = a whole ring at a time. */
  rings: boolean;
  shrinkEvery: number;
  /** Tiles about to close are shown this long before they do. */
  warnT: number;
  /** How long the round result shows before the next round (or the end). */
  overT: number;
}

export const CLASSIC: Cfg = {
  W,
  H,
  starts: STARTS,
  countT: COUNT_T,
  protT: 0,
  winRounds: WIN_ROUNDS,
  shrinkStart: ROUND_T,
  rings: false,
  shrinkEvery: SHRINK_EVERY,
  warnT: 0,
  overT: OVER_T,
};

/** Bomber Royale: rings close every 9 s from the 60 s mark (a 41x35 arena is closed by ~3.5 min). */
export const ROYALE_SHRINK_START = 60 * TICK_HZ;
export const ROYALE_RING_EVERY = 9 * TICK_HZ;
export const ROYALE_PROT_T = 3 * TICK_HZ;
export const ROYALE_MAX = 20;

const odd = (v: number) => 2 * Math.round((v - 1) / 2) + 1;

/** Arena size for a player count: 15x13 for up to 4, growing to 41x35 for 20. */
export function royaleSize(n: number): [number, number] {
  const extra = Math.max(0, Math.min(ROYALE_MAX, n) - 4) / 16;
  return [odd(W + 26 * extra), odd(H + 22 * extra)];
}

/** Spawn tiles spread over the arena: the corners first, then always the spot furthest from the others. */
export function spreadStarts(w: number, h: number, n: number): [number, number][] {
  const corners: [number, number][] = [
    [1, 1],
    [w - 2, h - 2],
    [w - 2, 1],
    [1, h - 2],
  ];
  const out = corners.slice(0, Math.min(n, 4));
  const cands: [number, number][] = [];
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) cands.push([x, y]);
  while (out.length < n) {
    let best = cands[0];
    let bd = -1;
    for (const c of cands) {
      let d = Infinity;
      for (const o of out) d = Math.min(d, (c[0] - o[0]) ** 2 + (c[1] - o[1]) ** 2);
      if (d > bd) {
        bd = d;
        best = c;
      }
    }
    out.push(best);
  }
  return out;
}

export function royaleCfg(n: number, seed: number): Cfg {
  const [w, h] = royaleSize(n);
  const spots = spreadStarts(w, h, n);
  // Who gets which spawn depends on the seed.
  const rng = mulberry32(seed ^ 0x5bd1e995);
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  return {
    W: w,
    H: h,
    starts: spots,
    countT: 2 * TICK_HZ,
    protT: ROYALE_PROT_T,
    winRounds: 0,
    shrinkStart: ROYALE_SHRINK_START,
    rings: true,
    shrinkEvery: ROYALE_RING_EVERY,
    warnT: 3 * TICK_HZ,
    overT: 3 * TICK_HZ,
  };
}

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
  /** Players this one knocked out this round. */
  kills: number;
  /** The tick they were knocked out (or left), -1 while in. */
  ko: number;
  /** Who knocked them out (-1: nobody, a wall, or themselves). */
  by: number;
  /** The last bomb-press counter seen from this player's input. */
  bc: number;
}

export interface Bomb {
  i: number;
  fuse: number;
  range: number;
  owner: number;
}

/** One bomb's explosion: how far the flame reached each way (4 bits per direction), while it lasts. */
export interface Blast {
  i: number;
  lens: number;
  left: number;
  owner: number;
}

export interface Input {
  /** Direction held (0-4). */
  d: number;
  /** Bomb presses so far: a bomb is dropped whenever this changes. */
  b: number;
}

export interface World {
  cfg: Cfg;
  W: number;
  H: number;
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
  /** Ticks left on each tile's flame, its connection bits and whose bomb it was (from the blasts). */
  flame: number[];
  fbits: number[];
  fown: number[];
  bombs: Bomb[];
  blasts: Blast[];
  players: Player[];
  /** How many tiles the arena has shrunk by (the first `shrink` of `sq`). */
  shrink: number;
  /** Sudden death: tiles in the order they close, and the round timer value when each one does. */
  sq: readonly number[];
  sqAt: readonly number[];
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

/** Tile index (in the classic arena unless a width is given). */
export const idx = (x: number, y: number, width = W) => y * width + x;
export const tileOf = (u: number) => Math.floor(u / SUB);
export const standIdx = (w: { W: number }, p: { x: number; y: number }) => tileOf(p.y) * w.W + tileOf(p.x);
export const centre = (t: number) => t * SUB + HALF;

/** The start areas (a spawn and its neighbours) never get soft blocks. */
export function isStartArea(x: number, y: number, cfg: Cfg = CLASSIC): boolean {
  return cfg.starts.some(([sx, sy]) => Math.abs(x - sx) + Math.abs(y - sy) <= 1);
}

export const isPillarSpot = (x: number, y: number, w = W, h = H) => x === 0 || y === 0 || x === w - 1 || y === h - 1 || (x % 2 === 0 && y % 2 === 0);

const SOFT_CHANCE = 0.7;
const HIDDEN_ITEMS: [number, number][] = [
  [I_BOMB, 8],
  [I_FIRE, 8],
  [I_SPEED, 5],
];

export function genMap(seed: number, cfg: Cfg = CLASSIC): { tiles: number[]; hidden: number[] } {
  const rng = mulberry32(seed);
  const tiles: number[] = [];
  for (let y = 0; y < cfg.H; y++) {
    for (let x = 0; x < cfg.W; x++) {
      if (isPillarSpot(x, y, cfg.W, cfg.H)) tiles.push(T_PILLAR);
      else if (isStartArea(x, y, cfg)) tiles.push(T_FLOOR);
      else tiles.push(rng() < SOFT_CHANCE ? T_SOFT : T_FLOOR);
    }
  }
  const soft = tiles.flatMap((t, i) => (t === T_SOFT ? [i] : []));
  for (let i = soft.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [soft[i], soft[j]] = [soft[j], soft[i]];
  }
  // Bigger arenas hide proportionally more power-ups.
  const scale = ((cfg.W - 2) * (cfg.H - 2)) / ((W - 2) * (H - 2));
  const hidden = tiles.map(() => I_NONE);
  let k = 0;
  for (const [item, count] of HIDDEN_ITEMS) for (let c = 0; c < Math.round(count * scale) && k < soft.length; c++) hidden[soft[k++]] = item;
  return { tiles, hidden };
}

/** Classic sudden death: the arena fills in a spiral from the outside in (pillars are skipped). */
function spiral(w: number, h: number): number[] {
  const out: number[] = [];
  let x0 = 1;
  let y0 = 1;
  let x1 = w - 2;
  let y1 = h - 2;
  const add = (x: number, y: number) => {
    if (!isPillarSpot(x, y, w, h)) out.push(y * w + x);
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
}

export const SPIRAL: readonly number[] = spiral(W, H);

/** Which ring of the arena a tile is in (0 = just inside the outer wall). */
export const ringOf = (x: number, y: number, w: number, h: number) => Math.min(x - 1, y - 1, w - 2 - x, h - 2 - y);

const schedules = new Map<string, { sq: number[]; sqAt: number[] }>();

/** The sudden-death schedule for a config: tiles in closing order, and when each closes. */
export function shrinkSchedule(cfg: Cfg): { sq: readonly number[]; sqAt: readonly number[] } {
  const key = `${cfg.W}x${cfg.H}/${+cfg.rings}/${cfg.shrinkStart}/${cfg.shrinkEvery}`;
  let s = schedules.get(key);
  if (!s) {
    const sq = spiral(cfg.W, cfg.H);
    let sqAt: number[];
    if (cfg.rings) {
      const ring = (i: number) => ringOf(i % cfg.W, Math.floor(i / cfg.W), cfg.W, cfg.H);
      sq.sort((a, b) => ring(a) - ring(b));
      sqAt = sq.map((i) => cfg.shrinkStart + ring(i) * cfg.shrinkEvery);
    } else sqAt = sq.map((_, k) => cfg.shrinkStart + k * cfg.shrinkEvery);
    schedules.set(key, (s = { sq, sqAt }));
  }
  return s;
}

/** Ticks until the next tiles close (or -1 if none are left). */
export function nextShrinkIn(w: World): number {
  const at = w.sqAt[w.shrink];
  return at === undefined ? -1 : Math.max(0, at - w.timer);
}

/** Tiles that will close within the warning time. */
export function closingTiles(w: World): number[] {
  const out: number[] = [];
  if (w.phase !== PH_PLAY) return out;
  for (let k = w.shrink; k < w.sq.length && w.sqAt[k] - w.timer <= w.cfg.warnT; k++) out.push(w.sq[k]);
  return out;
}

function newPlayer(): Player {
  return {
    x: 0,
    y: 0,
    alive: false,
    dc: false,
    out: false,
    bombs: START_BOMBS,
    range: START_RANGE,
    speed: 0,
    face: 3,
    moving: false,
    wins: 0,
    kills: 0,
    ko: -1,
    by: -1,
    bc: 0,
  };
}

export function newMatch(seed: number, n: number, cfg: Cfg = CLASSIC): World {
  const { sq, sqAt } = shrinkSchedule(cfg);
  const w: World = {
    cfg,
    W: cfg.W,
    H: cfg.H,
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
    fown: [],
    bombs: [],
    blasts: [],
    players: Array.from({ length: n }, newPlayer),
    shrink: 0,
    sq,
    sqAt,
    grace: -1,
    winner: -1,
    chg: [],
  };
  startRound(w);
  return w;
}

/** Bomber Royale's world for `n` players. */
export const newRoyale = (seed: number, n: number) => newMatch(seed, n, royaleCfg(n, seed));

/** Lays out the arena for `w.round` and puts everyone (still in the match) back on their spawns. */
export function startRound(w: World): void {
  const { tiles, hidden } = genMap(roundSeed(w.seed, w.round), w.cfg);
  w.tiles = tiles;
  w.hidden = hidden;
  w.items = tiles.map(() => I_NONE);
  w.flame = tiles.map(() => 0);
  w.fbits = tiles.map(() => 0);
  w.fown = tiles.map(() => -1);
  w.bombs = [];
  w.blasts = [];
  w.phase = PH_COUNT;
  w.timer = 0;
  w.shrink = 0;
  w.grace = -1;
  w.winner = -1;
  w.chg = [];
  const starts = w.cfg.starts;
  w.players.forEach((p, i) => {
    const [sx, sy] = starts[i % starts.length];
    Object.assign(p, {
      x: centre(sx),
      y: centre(sy),
      alive: !p.out,
      bombs: START_BOMBS,
      range: START_RANGE,
      speed: 0,
      face: 3,
      moving: false,
      kills: 0,
      ko: p.out ? p.ko : -1,
      by: -1,
    });
  });
}

/** A player leaves the match for good. */
export function setOut(w: World, i: number): void {
  const p = w.players[i];
  if (!p) return;
  if (p.alive || p.ko < 0) p.ko = w.tick;
  p.out = true;
  p.alive = false;
  p.moving = false;
}

export const bombAt = (w: World, i: number) => w.bombs.find((b) => b.i === i);

/** Whether a player may walk onto tile (x, y): floor without a bomb on it. */
export function passable(w: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= w.W || y >= w.H) return false;
  const i = y * w.W + x;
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

/** Rebuilds the per-tile flames from the live blasts. */
export function paintFlames(w: World): void {
  w.flame.fill(0);
  w.fbits.fill(0);
  w.fown.fill(-1);
  for (const bl of w.blasts) {
    const paint = (i: number, bits: number) => {
      if (bl.left >= w.flame[i]) {
        w.flame[i] = bl.left;
        w.fown[i] = bl.owner;
      }
      w.fbits[i] |= bits;
    };
    let centreBits = F_CENTER;
    const bx = bl.i % w.W;
    const by = Math.floor(bl.i / w.W);
    for (let d = 1; d <= 4; d++) {
      const len = (bl.lens >> (4 * (d - 1))) & 15;
      if (len > 0) centreBits |= dirBit(d);
      const [dx, dy] = DIRS[d];
      for (let k = 1; k <= len; k++) paint((by + dy * k) * w.W + bx + dx * k, dirBit(opposite(d)) | (k < len ? dirBit(d) : 0));
    }
    paint(bl.i, centreBits);
  }
}

/** Sets off every bomb whose fuse has run out, and any bombs their flames reach (chain reactions). */
function explode(w: World): boolean {
  const queue = w.bombs.filter((b) => b.fuse <= 0);
  if (!queue.length) return false;
  const burnt = new Set<number>();
  while (queue.length) {
    const b = queue.shift()!;
    const at = w.bombs.indexOf(b);
    if (at < 0) continue;
    w.bombs.splice(at, 1);
    const bx = b.i % w.W;
    const by = Math.floor(b.i / w.W);
    let lens = 0;
    for (let d = 1; d <= 4; d++) {
      const [dx, dy] = DIRS[d];
      let len = 0;
      for (let k = 1; k <= b.range; k++) {
        const x = bx + dx * k;
        const y = by + dy * k;
        if (x < 0 || y < 0 || x >= w.W || y >= w.H) break;
        const i = y * w.W + x;
        const t = w.tiles[i];
        if (t === T_PILLAR || t === T_WALL) break;
        len = k;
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
      lens |= len << (4 * (d - 1));
    }
    w.blasts.push({ i: b.i, lens, left: FLAME_T, owner: b.owner });
  }
  for (const i of burnt) {
    w.tiles[i] = T_FLOOR;
    w.items[i] = w.hidden[i] ?? I_NONE;
    w.hidden[i] = I_NONE;
    w.chg.push(i);
  }
  return true;
}

function pickUp(w: World, p: Player): void {
  const i = standIdx(w, p);
  const item = w.items[i];
  if (!item) return;
  if (item === I_BOMB) p.bombs = Math.min(MAX_BOMBS, p.bombs + 1);
  if (item === I_FIRE) p.range = Math.min(MAX_RANGE, p.range + 1);
  if (item === I_SPEED) p.speed = Math.min(MAX_SPEED, p.speed + 1);
  w.items[i] = I_NONE;
  w.chg.push(i);
}

function dropBomb(w: World, p: Player, owner: number): void {
  const i = standIdx(w, p);
  if (w.tiles[i] !== T_FLOOR || bombAt(w, i)) return;
  if (w.bombs.filter((b) => b.owner === owner).length >= p.bombs) return;
  w.bombs.push({ i, fuse: FUSE, range: p.range, owner });
}

/** Closes tile `i` (it becomes a wall). Clients replay this from `shrink`, so it isn't in `chg`. */
function closeTile(w: World, i: number): void {
  w.tiles[i] = T_WALL;
  w.items[i] = I_NONE;
  w.hidden[i] = I_NONE;
  w.bombs = w.bombs.filter((b) => b.i !== i);
}

export const activePlayers = (w: World) => w.players.filter((p) => !p.out).length;
export const alivePlayers = (w: World) => w.players.filter((p) => p.alive).length;

function knockOut(w: World, i: number, by: number): void {
  const p = w.players[i];
  p.alive = false;
  p.moving = false;
  p.ko = w.tick;
  p.by = by === i ? -1 : by;
  if (p.by >= 0 && w.players[p.by]) w.players[p.by].kills++;
}

/** Advances the world one tick. `inputs[i]` is player i's input (missing = standing still). */
export function step(w: World, inputs: (Input | undefined)[]): void {
  w.tick++;
  w.timer++;
  if (w.phase === PH_DONE) return;
  if (w.phase === PH_OVER) {
    if (w.timer < w.cfg.overT) return;
    if (!w.cfg.winRounds || w.players.some((p) => p.wins >= w.cfg.winRounds) || activePlayers(w) < 2) {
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
    if (w.timer >= w.cfg.countT) {
      w.phase = PH_PLAY;
      w.timer = 0;
    }
    return;
  }

  let repaint = w.blasts.length > 0;
  for (const bl of w.blasts) bl.left--;
  if (repaint) w.blasts = w.blasts.filter((bl) => bl.left > 0);
  for (const b of w.bombs) b.fuse--;
  if (explode(w)) repaint = true;
  if (repaint) paintFlames(w);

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

  while (w.shrink < w.sq.length && w.sqAt[w.shrink] <= w.timer) closeTile(w, w.sq[w.shrink++]);

  const shielded = w.timer < w.cfg.protT;
  w.players.forEach((p, i) => {
    if (!p.alive) return;
    const t = standIdx(w, p);
    if (w.tiles[t] !== T_FLOOR) knockOut(w, i, -1);
    else if (w.flame[t] > 0 && !shielded) knockOut(w, i, w.fown[t]);
  });

  const alive = w.players.flatMap((p, i) => (p.alive ? [i] : []));
  if (w.grace < 0) {
    if (alive.length <= 1) w.grace = END_GRACE;
  } else if (--w.grace <= 0) {
    if (alive.length === 1) {
      w.winner = alive[0];
      w.players[alive[0]].wins++;
    } else {
      // Everyone who went in the last moments goes out together.
      w.winner = -2;
      const from = w.tick - END_GRACE;
      for (const p of w.players) if (p.ko >= from) p.ko = from;
    }
    w.grace = -1;
    w.phase = PH_OVER;
    w.timer = 0;
  }
}

/** Final standings of a match of rounds: most round wins first (players still in ahead of those who left). */
export function ranking(w: World): number[] {
  return w.players.map((_, i) => i).sort((a, b) => w.players[b].wins - w.players[a].wins || +w.players[a].out - +w.players[b].out || a - b);
}

export interface Place {
  i: number;
  /** 1 = winner; players knocked out at the same moment share a place. */
  place: number;
  kills: number;
  left: boolean;
}

/** Bomber Royale standings: the last one standing first, then by who lasted longest (KOs break ties). */
export function royaleRanking(w: World): Place[] {
  const last = (i: number) => (w.players[i].alive ? Infinity : w.players[i].ko);
  const order = w.players.map((_, i) => i).sort((a, b) => last(b) - last(a) || w.players[b].kills - w.players[a].kills || a - b);
  return order.map((i) => ({
    i,
    place: 1 + order.filter((j) => last(j) > last(i)).length,
    kills: w.players[i].kills,
    left: w.players[i].out,
  }));
}

/* ---------- Snapshots (host → players) ---------- */

/** Compact host state: small integers and flat arrays to keep messages tiny. */
export interface Snap {
  t: number;
  r: number;
  ph: number;
  pt: number;
  sh: number;
  gr: number;
  wn: number;
  /** Per player: x, y, flags, bombs, range, speed, wins, input ack, KOs. */
  p: number[][];
  /** Bombs, flat: tile, fuse. */
  b: number[];
  /** Blasts, flat: tile, lengths (4 bits per direction), ticks left, owner. */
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
      p.kills,
    ]),
    b: w.bombs.flatMap((b) => [b.i, b.fuse]),
    f: w.blasts.flatMap((bl) => [bl.i, bl.lens, bl.left, bl.owner]),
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

/**
 * Applies a host snapshot to a player's copy of the world. Returns the input acks per player, or null
 * if the snapshot can't be used (a partial one while we still need a full state, or a malformed one).
 */
export function applySnap(w: World, s: Snap, needFull = false): number[] | null {
  if (!s || typeof s !== 'object' || !Array.isArray(s.p)) return null;
  const tiles = w.W * w.H;
  const round = int(s.r, 1, 1e6);
  if (typeof s.G === 'string') {
    if (s.G.length !== tiles || !/^[0-9a-f]+$/.test(s.G)) return null;
    for (let i = 0; i < tiles; i++) {
      const v = parseInt(s.G[i], 16);
      w.tiles[i] = Math.min(T_WALL, v >> 2);
      w.items[i] = v & 3;
    }
  } else {
    if (needFull) return null;
    if (round !== w.round) {
      // A new round: its layout comes from the seed, and the changes since then follow.
      const { tiles: fresh } = genMap(roundSeed(w.seed, round), w.cfg);
      w.tiles = fresh;
      w.items = fresh.map(() => I_NONE);
    }
    const g = nums(s.g);
    for (let k = 0; k + 1 < g.length; k += 2) {
      const i = int(g[k], 0, tiles - 1);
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
  w.shrink = int(s.sh, 0, w.sq.length);
  for (let k = 0; k < w.shrink; k++) {
    w.tiles[w.sq[k]] = T_WALL;
    w.items[w.sq[k]] = I_NONE;
  }
  w.grace = int(s.gr, -1, END_GRACE);
  w.winner = int(s.wn, -2, w.n - 1);
  const acks: number[] = [];
  w.players.forEach((p, i) => {
    const a = nums(s.p[i]);
    if (a.length < 8) return;
    const fl = int(a[2], 0, 255);
    p.x = int(a[0], 0, w.W * SUB - 1);
    p.y = int(a[1], 0, w.H * SUB - 1);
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
    p.kills = int(a[8], 0, 99);
  });
  const b = nums(s.b);
  w.bombs = [];
  for (let k = 0; k + 1 < b.length; k += 2) w.bombs.push({ i: int(b[k], 0, tiles - 1), fuse: int(b[k + 1], 0, FUSE), range: 1, owner: -1 });
  const f = nums(s.f);
  w.blasts = [];
  for (let k = 0; k + 3 < f.length; k += 4) {
    const i = int(f[k], 0, tiles - 1);
    const bx = i % w.W;
    const by = Math.floor(i / w.W);
    // Keep the flames inside the arena whatever the lengths say.
    const room = [by, w.W - 1 - bx, w.H - 1 - by, bx];
    const raw = int(f[k + 1], 0, 0xffff);
    let lens = 0;
    for (let d = 1; d <= 4; d++) lens |= Math.min(room[d - 1], (raw >> (4 * (d - 1))) & 15) << (4 * (d - 1));
    w.blasts.push({ i, lens, left: int(f[k + 2], 1, FLAME_T), owner: int(f[k + 3], -1, w.n - 1) });
  }
  paintFlames(w);
  w.chg = [];
  return acks;
}
