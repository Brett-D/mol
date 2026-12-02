/**
 * MOL Ski simulation. Pure and deterministic: no DOM, no Math.random, no clocks.
 * The same seed gives the same course, and the same seed + input sequence gives the same run,
 * so the multiplayer race can replay or verify runs and send skier states as ghosts.
 *
 * World units: x grows to the right, y grows downhill, both in world pixels (PX_PER_M per metre).
 * Obstacles are anchored at their base (bottom centre); the skier is anchored at the feet.
 */

export type Mode = 'freestyle' | 'slalom' | 'long' | 'race';

export const STEP_MS = 1000 / 60;
export const CHUNK = 400;
export const PX_PER_M = 16;
export const CRASH_MS = 1200;
export const HOP_MS = 450;
export const BEAST_AT_M = 2000;
/** The beast comes back this much further down after it gave up. */
export const BEAST_AGAIN_M = 1000;
/** px/s: faster than straight skiing (300), slower than a tuck (420). */
export const BEAST_SPEED = 340;
export const SLALOM_GATES = 20;
/** Race mode: the finish line is this far down. */
export const RACE_M = 1500;
export const SLALOM_PENALTY_MS = 5000;
/** Slalom: the corridor (|x| < LANE) kept free of crash obstacles. */
export const SLALOM_LANE = 240;

export type ObstacleKind = 'tree-s' | 'tree-m' | 'tree-l' | 'dead' | 'rock' | 'stump' | 'mogul' | 'ramp' | 'marker' | 'sign';

export interface Obstacle {
  id: string;
  kind: ObstacleKind;
  x: number;
  y: number;
}

/** Half-width / half-height of each obstacle's footprint; null = decoration you can ski through. */
export const HITBOX: Record<ObstacleKind, readonly [number, number] | null> = {
  'tree-s': [4, 3],
  'tree-m': [5, 3],
  'tree-l': [6, 4],
  dead: [4, 3],
  rock: [6, 3],
  stump: [4, 3],
  mogul: [8, 3],
  ramp: [9, 4],
  marker: null,
  sign: null,
};

export const CRASHERS: ReadonlySet<ObstacleKind> = new Set<ObstacleKind>(['tree-s', 'tree-m', 'tree-l', 'dead', 'rock', 'stump']);

/** Skier footprint half-extents. */
const PW = 3;
const PH = 2;

export interface Gate {
  i: number;
  x: number;
  y: number;
  /** Pass left of blue flags and right of red flags (blue flags stand left of centre, red ones right: weave!). */
  color: 'blue' | 'red';
}

export interface Chunk {
  cx: number;
  cy: number;
  obstacles: Obstacle[];
}

export interface CourseOptions {
  /** No generated obstacles or other skiers (tests, tutorials); slalom gates are still placed. */
  empty?: boolean;
  /** Other skiers and snowboarders on the slope (default true). */
  npcs?: boolean;
}

export interface GameOptions extends CourseOptions {
  /** The snow beast chases this skier in Freestyle / Long Run (default true; multiplayer runs its own). */
  beast?: boolean;
}

export interface Course {
  seed: number;
  mode: Mode;
  empty: boolean;
  npcs: boolean;
  gates: Gate[];
  finishY: number | null;
  /** Lazily generated chunks: a memo of a pure function of (seed, mode, cx, cy), plus placed obstacles. */
  chunks: Map<string, Chunk>;
  placed: number;
}

// ---------- seeded randomness ----------

export function hash(...vals: number[]): number {
  let h = 0x811c9dc5;
  for (const v of vals) {
    h = Math.imul(h ^ (v | 0), 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  return h >>> 0;
}

/** mulberry32: small, fast, good enough for level generation. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MODE_SALT: Record<Mode, number> = { freestyle: 11, slalom: 23, long: 37, race: 53 };

// ---------- course ----------

export function createCourse(seed: number, mode: Mode, opts: CourseOptions = {}): Course {
  const gates: Gate[] = [];
  let finishY: number | null = null;
  if (mode === 'slalom') {
    const r = rng(hash(seed, 7777));
    let y = 480;
    for (let i = 0; i < SLALOM_GATES; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      gates.push({ i, x: Math.round(side * (35 + r() * 60)), y: Math.round(y), color: side < 0 ? 'blue' : 'red' });
      y += 340 + r() * 80;
    }
    finishY = Math.round(y + 160);
  }
  if (mode === 'race') finishY = RACE_M * PX_PER_M;
  return { seed: seed >>> 0, mode, empty: !!opts.empty, npcs: opts.npcs !== false, gates, finishY, chunks: new Map(), placed: 0 };
}

const KIND_WEIGHTS = (mode: Mode): [ObstacleKind, number][] => [
  ['tree-s', 14],
  ['tree-m', 16],
  ['tree-l', 10],
  ['dead', 6],
  ['rock', 9],
  ['stump', 6],
  ['mogul', 8],
  ['ramp', mode === 'freestyle' ? 10 : mode === 'race' ? 6 : 4],
  ['marker', 2],
  ['sign', 1.5],
];

function pick<T>(r: () => number, weights: [T, number][]): T {
  let total = 0;
  for (const [, w] of weights) total += w;
  let v = r() * total;
  for (const [k, w] of weights) {
    v -= w;
    if (v < 0) return k;
  }
  return weights[weights.length - 1][0];
}

function genChunk(c: Course, cx: number, cy: number): Chunk {
  const obstacles: Obstacle[] = [];
  const chunk: Chunk = { cx, cy, obstacles };
  if (c.empty) return chunk;
  const r = rng(hash(c.seed, cx, cy, MODE_SALT[c.mode]));
  const depth = Math.max(0, cy);
  let n = 4 + Math.min(9, Math.floor(depth / 6)) + Math.floor(r() * 3);
  if (c.mode === 'long') n += 1;
  const weights = KIND_WEIGHTS(c.mode);
  let k = 0;
  const place = (kind: ObstacleKind, x: number, y: number) => {
    x = Math.round(x);
    y = Math.round(y);
    if (Math.abs(x) < 100 && y > -170 && y < 240) return; // keep the start clear
    if (c.mode === 'slalom' && c.finishY !== null && y > -200 && y < c.finishY + 120) {
      if (Math.abs(x) < SLALOM_LANE && (CRASHERS.has(kind) || kind === 'ramp')) return;
      for (const g of c.gates) if (Math.abs(g.x - x) < 34 && Math.abs(g.y - y) < 34) return;
      if (Math.abs(y - c.finishY) < 30 && Math.abs(x) < SLALOM_LANE + 20) return;
    }
    const gap = kind === 'mogul' ? 18 : 26;
    for (const o of obstacles) if ((o.x - x) ** 2 + (o.y - y) ** 2 < gap * gap) return;
    obstacles.push({ id: `${cx}:${cy}:${k++}`, kind, x, y });
  };
  for (let i = 0; i < n; i++) {
    const kind = pick(r, weights);
    const x = cx * CHUNK + 16 + r() * (CHUNK - 32);
    const y = cy * CHUNK + 16 + r() * (CHUNK - 32);
    place(kind, x, y);
  }
  if (r() < 0.2) {
    // a mogul field
    const mx = cx * CHUNK + 80 + r() * (CHUNK - 160);
    const my = cy * CHUNK + 60 + r() * (CHUNK - 120);
    const count = 4 + Math.floor(r() * 5);
    for (let i = 0; i < count; i++) place('mogul', mx + (r() - 0.5) * 130, my + (r() - 0.5) * 90);
  }
  return chunk;
}

export function getChunk(c: Course, cx: number, cy: number): Chunk {
  const key = `${cx},${cy}`;
  let ch = c.chunks.get(key);
  if (!ch) {
    ch = genChunk(c, cx, cy);
    c.chunks.set(key, ch);
  }
  return ch;
}

/** Puts an extra obstacle on the course (tests, tutorials, race events). */
export function placeObstacle(c: Course, kind: ObstacleKind, x: number, y: number): Obstacle {
  const o: Obstacle = { id: `p${c.placed++}`, kind, x, y };
  getChunk(c, Math.floor(x / CHUNK), Math.floor(y / CHUNK)).obstacles.push(o);
  return o;
}

/** Obstacles whose anchor lies inside the rectangle (inclusive). */
export function obstaclesIn(c: Course, x0: number, y0: number, x1: number, y1: number): Obstacle[] {
  const out: Obstacle[] = [];
  for (let cy = Math.floor(y0 / CHUNK); cy <= Math.floor(y1 / CHUNK); cy++)
    for (let cx = Math.floor(x0 / CHUNK); cx <= Math.floor(x1 / CHUNK); cx++)
      for (const o of getChunk(c, cx, cy).obstacles) if (o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1) out.push(o);
  return out;
}

// ---------- skier ----------

/**
 * One skier. Small, flat and JSON-safe, so it can be sent to other players as a ghost.
 * heading: -3..3 = hard left .. straight down .. hard right; -4 / 4 = stopped sideways facing left / right.
 */
export interface Skier {
  x: number;
  y: number;
  heading: number;
  /** Last side turned to (-1 / 1), used when braking from straight down. */
  side: number;
  /** px/s along the heading. */
  speed: number;
  tuck: boolean;
  /** ms left in the air (0 = on the snow) and the length of the current jump. */
  air: number;
  airTotal: number;
  /** Trick being performed (0 none, see TRICKS) and ms until it's finished. */
  trick: number;
  trickMs: number;
  /** Tricks done in this jump, and style points waiting for a clean landing. */
  tricks: number;
  pending: number;
  /** Game time (ms) until which the skier is lying in the snow. */
  crashedUntil: number;
  style: number;
  /** Obstacle we're overlapping and already dealt with (so you can get up and ski off). */
  touch: string | null;
}

export const TRICKS = [
  null,
  { name: 'Spin left', ms: 400, pts: 30 },
  { name: 'Spin right', ms: 400, pts: 30 },
  { name: 'Grab', ms: 300, pts: 20 },
  { name: 'Splits', ms: 300, pts: 25 },
] as const;

/** sin / cos of the heading angles 0°, 25°, 50°, 75°, 90° (literals: identical on every JS engine). */
const SIN = [0, 0.4226182617, 0.7660444431, 0.9659258263, 1];
const COS = [1, 0.906307787, 0.6427876097, 0.2588190451, 0];
export const HEADING_DEG = [0, 25, 50, 75, 90];
const TARGET = [300, 260, 180, 90, 0];
const TUCK_FACTOR = 1.4;
const ACCEL = 200;
const TUCK_ACCEL = 280;
const WALK_PX = 2;

export function headingDir(h: number): [number, number] {
  const a = Math.min(4, Math.abs(h));
  return [Math.sign(h) * SIN[a], COS[a]];
}

export function newSkier(x = 0, y = 0): Skier {
  return { x, y, heading: 0, side: 1, speed: 0, tuck: false, air: 0, airTotal: 0, trick: 0, trickMs: 0, tricks: 0, pending: 0, crashedUntil: 0, style: 0, touch: null };
}

const SKIER_KEYS = ['x', 'y', 'heading', 'side', 'speed', 'tuck', 'air', 'airTotal', 'trick', 'trickMs', 'tricks', 'pending', 'crashedUntil', 'style', 'touch'] as const;
export type SkierWire = (number | boolean | string | null)[];

/** Compact array form of a skier for the network. */
export function encodeSkier(s: Skier): SkierWire {
  return SKIER_KEYS.map((k) => s[k]);
}

export function decodeSkier(w: SkierWire): Skier {
  const s = newSkier();
  const rec = s as unknown as Record<string, unknown>;
  SKIER_KEYS.forEach((k, i) => {
    if (w[i] !== undefined) rec[k] = w[i];
  });
  return s;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Ghost smoothing between two received states: positions blend, discrete fields switch at the midpoint. */
export function interpolate(a: Skier, b: Skier, t: number): Skier {
  const f = Math.max(0, Math.min(1, t));
  const base = f < 0.5 ? a : b;
  return { ...base, x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), speed: lerp(a.speed, b.speed, f) };
}

/** Height above the snow, in px. */
export function airHeight(s: Skier): number {
  if (s.air <= 0 || s.airTotal <= 0) return 0;
  const q = 1 - s.air / s.airTotal;
  const h = Math.min(48, s.airTotal / 25);
  return 4 * h * q * (1 - q);
}

export const isCrashed = (s: Skier, t: number) => t < s.crashedUntil;

// ---------- game ----------

export interface Npc {
  id: number;
  kind: 'skier' | 'board';
  x: number;
  y: number;
  baseX: number;
  vy: number;
  amp: number;
  period: number;
  /** Movement clock (stops while they're down). */
  clock: number;
  heading: number;
  downUntil: number;
  palette: number;
}

export interface Beast {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export type Fx = 'crash' | 'hop' | 'jump' | 'land' | 'trick' | 'bump' | 'gate' | 'miss' | 'beast' | 'caught' | 'finish';

export interface GameState {
  course: Course;
  mode: Mode;
  /** Game time, ms. */
  t: number;
  player: Skier;
  status: 'play' | 'caught' | 'finished';
  /** Game time when the run ended. */
  endT: number;
  npcs: Npc[];
  npcRow: number;
  beast: Beast | null;
  /** Spawn the beast once the skier passes this y (null = never). */
  beastNextY: number | null;
  gate: number;
  gatesPassed: number;
  gatesMissed: number;
  /** Slalom penalty, ms. */
  penalty: number;
  /** What happened during the last step (sounds, effects). */
  fx: Fx[];
}

export interface SkiInput {
  /** Turn one notch (key press / phone button). In the air: spin trick. */
  turn?: -1 | 0 | 1;
  /** Desired heading -4..4 (mouse / finger / tilt); null = keep. */
  aim?: number | null;
  /** Point straight downhill (Down pressed). In the air: splits trick. */
  downhill?: boolean;
  /** Turn sideways to stop (Up pressed). In the air: grab trick. */
  slow?: boolean;
  /** Tuck for speed (Down held; only while pointing straight down). */
  tuck?: boolean;
  /** Jump (pressed). In the air: grab trick. */
  jump?: boolean;
}

export function createGame(seed: number, mode: Mode, opts: GameOptions = {}): GameState {
  return {
    course: createCourse(seed, mode, opts),
    mode,
    t: 0,
    player: newSkier(),
    status: 'play',
    endT: 0,
    npcs: [],
    npcRow: 0,
    beast: null,
    beastNextY: (mode === 'freestyle' || mode === 'long') && opts.beast !== false ? BEAST_AT_M * PX_PER_M : null,
    gate: 0,
    gatesPassed: 0,
    gatesMissed: 0,
    penalty: 0,
    fx: [],
  };
}

function crash(p: Skier, t: number, fx: Fx[], touch: string) {
  p.crashedUntil = t + CRASH_MS;
  p.speed = 0;
  p.air = 0;
  p.airTotal = 0;
  p.trick = 0;
  p.trickMs = 0;
  p.tricks = 0;
  p.pending = 0;
  p.tuck = false;
  p.touch = touch;
  fx.push('crash');
}

function takeOff(p: Skier, ms: number) {
  p.air = ms;
  p.airTotal = ms;
  p.tricks = 0;
  p.pending = 0;
  p.tuck = false;
}

function setHeading(p: Skier, h: number) {
  p.heading = Math.max(-4, Math.min(4, Math.round(h)));
  if (p.heading !== 0) p.side = Math.sign(p.heading);
}

function groundControl(p: Skier, input: SkiInput, fx: Fx[]) {
  if (input.aim !== undefined && input.aim !== null && Number.isFinite(input.aim)) setHeading(p, input.aim);
  const turn = input.turn ?? 0;
  if (turn) {
    if (Math.abs(p.heading) === 4 && Math.sign(p.heading) === turn) p.x += turn * WALK_PX;
    else setHeading(p, p.heading + turn);
  }
  if (input.downhill) setHeading(p, 0);
  if (input.slow && Math.abs(p.heading) !== 4) setHeading(p, (p.heading === 0 ? p.side : Math.sign(p.heading)) * 4);
  p.tuck = !!input.tuck && p.heading === 0;
  if (input.jump) {
    takeOff(p, HOP_MS);
    fx.push('hop');
  }
}

function startTrick(p: Skier, id: number, fx: Fx[]) {
  const tr = TRICKS[id];
  if (!tr || p.trickMs > 0) return;
  p.trick = id;
  p.trickMs = tr.ms;
  p.pending += Math.round(tr.pts * (1 + 0.5 * p.tricks));
  p.tricks++;
  fx.push('trick');
}

function airControl(p: Skier, input: SkiInput, fx: Fx[]) {
  if (input.turn === -1) startTrick(p, 1, fx);
  else if (input.turn === 1) startTrick(p, 2, fx);
  else if (input.slow || input.jump) startTrick(p, 3, fx);
  else if (input.downhill) startTrick(p, 4, fx);
}

function updateSpeed(p: Skier, sec: number) {
  const h = Math.min(4, Math.abs(p.heading));
  const target = TARGET[h] * (p.tuck ? TUCK_FACTOR : 1);
  if (p.speed < target) p.speed = Math.min(target, p.speed + (p.tuck ? TUCK_ACCEL : ACCEL) * sec);
  else p.speed = Math.max(target, p.speed - (h === 4 ? 600 : 300) * sec);
}

const overlaps = (p: Skier, x: number, y: number, hw: number, hh: number) => Math.abs(x - p.x) < hw + PW && Math.abs(y - p.y) < hh + PH;

function collide(s: GameState, p: Skier, t: number, fx: Fx[]) {
  let touching = false;
  for (const o of obstaclesIn(s.course, p.x - 20, p.y - 20, p.x + 20, p.y + 20)) {
    const hb = HITBOX[o.kind];
    if (!hb || !overlaps(p, o.x, o.y, hb[0], hb[1])) continue;
    if (o.id === p.touch) {
      touching = true;
      continue;
    }
    if (CRASHERS.has(o.kind)) {
      crash(p, t, fx, o.id);
      return;
    }
    if (o.kind === 'mogul') {
      p.speed *= 0.6;
      takeOff(p, 180);
      p.touch = o.id;
      fx.push('bump');
      return;
    }
    if (o.kind === 'ramp' && p.speed > 80) {
      takeOff(p, Math.max(600, Math.min(1500, 500 + p.speed * 2)));
      p.pending = 10;
      p.touch = o.id;
      fx.push('jump');
      return;
    }
  }
  for (const n of s.npcs) {
    const id = `n${n.id}`;
    if (!overlaps(p, n.x, n.y, 4, 3)) continue;
    if (id === p.touch) {
      touching = true;
      continue;
    }
    if (t < n.downUntil) continue;
    n.downUntil = t + 1600;
    crash(p, t, fx, id);
    return;
  }
  if (!touching) p.touch = null;
}

function spawnNpcs(s: GameState, row: number) {
  if (row < 2 || s.course.empty || !s.course.npcs || s.mode === 'slalom') return;
  const r = rng(hash(s.course.seed, 99, row));
  const count = (r() < 0.5 ? 1 : 0) + (r() < 0.2 ? 1 : 0);
  for (let i = 0; i < count; i++) {
    const kind = r() < 0.35 ? 'board' : 'skier';
    const x = Math.round(s.player.x + (r() - 0.5) * 480);
    s.npcs.push({
      id: row * 10 + i,
      kind,
      x,
      y: Math.round(row * CHUNK + r() * CHUNK),
      baseX: x,
      vy: kind === 'board' ? 150 + r() * 60 : 90 + r() * 60,
      amp: 20 + r() * 60,
      period: 1500 + r() * 2500,
      clock: 0,
      heading: 0,
      downUntil: 0,
      palette: Math.floor(r() * 3),
    });
  }
}

function moveNpcs(s: GameState, t: number, dt: number) {
  const sec = dt / 1000;
  for (const n of s.npcs) {
    if (t < n.downUntil) continue;
    n.clock += dt;
    const nx = n.baseX + n.amp * Math.sin((n.clock / n.period) * Math.PI * 2);
    const vx = (nx - n.x) / sec;
    const deg = (Math.atan2(vx, n.vy) * 180) / Math.PI;
    n.heading = Math.max(-3, Math.min(3, Math.round(deg / 25)));
    n.x = nx;
    n.y += n.vy * sec;
  }
  s.npcs = s.npcs.filter((n) => n.y > s.player.y - 600 && n.y < s.player.y + 3000);
}

/** Where the beast appears when it starts chasing a skier at (x, y). */
export function spawnBeast(seed: number, x: number, y: number): Beast {
  const side = hash(seed, Math.floor(y)) & 1 ? -1 : 1;
  return { x: x + side * 140, y: y - 300, vx: 0, vy: 0 };
}

/** The beast after running towards (x, y) for dtMs. */
export function chase(b: Beast, x: number, y: number, dtMs: number): Beast {
  const n = { ...b };
  const dx = x - b.x;
  const dy = y - b.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const move = Math.min(d, (BEAST_SPEED * dtMs) / 1000);
  if (d > 0) {
    n.vx = (dx / d) * BEAST_SPEED;
    n.vy = (dy / d) * BEAST_SPEED;
    n.x += (dx / d) * move;
    n.y += (dy / d) * move;
  }
  return n;
}

export const beastReaches = (b: Beast, x: number, y: number) => Math.abs(x - b.x) < 9 && Math.abs(y - b.y) < 9;
/** The beast is this far behind and gives up. */
export const BEAST_GIVE_UP = 2600;

function grab(s: GameState, b: Beast, fx: Fx[]) {
  const p = s.player;
  s.status = 'caught';
  s.endT = s.t;
  s.beast = { ...b, x: p.x, y: p.y };
  p.speed = 0;
  p.air = 0;
  p.airTotal = 0;
  p.trick = 0;
  p.trickMs = 0;
  fx.push('caught');
}

/** The run ends in the beast's arms (multiplayer: a beast simulated outside the engine). */
export function caughtBy(prev: GameState, b: Beast): GameState {
  const s: GameState = { ...prev, player: { ...prev.player }, fx: [...prev.fx] };
  if (s.status === 'play') grab(s, b, s.fx);
  return s;
}

function moveBeast(s: GameState, p: Skier, dt: number, fx: Fx[]) {
  if (s.beastNextY === null) return;
  if (!s.beast) {
    if (p.y < s.beastNextY) return;
    s.beast = spawnBeast(s.course.seed, p.x, p.y);
    fx.push('beast');
  }
  if (p.y - s.beast.y > BEAST_GIVE_UP) {
    s.beast = null;
    s.beastNextY = p.y + BEAST_AGAIN_M * PX_PER_M;
    return;
  }
  const b = chase(s.beast, p.x, p.y, dt);
  s.beast = b;
  if (beastReaches(b, p.x, p.y)) grab(s, b, fx);
}

function checkGates(s: GameState, p: Skier, t: number, fx: Fx[]) {
  const gates = s.course.gates;
  while (s.gate < gates.length && p.y >= gates[s.gate].y) {
    const g = gates[s.gate];
    if (g.color === 'blue' ? p.x < g.x : p.x > g.x) {
      s.gatesPassed++;
      fx.push('gate');
    } else {
      s.gatesMissed++;
      s.penalty += SLALOM_PENALTY_MS;
      fx.push('miss');
    }
    s.gate++;
  }
  if (s.course.finishY !== null && p.y >= s.course.finishY) {
    s.status = 'finished';
    s.endT = t;
    fx.push('finish');
  }
}

/** Advances the game by dtMs (normally STEP_MS). Returns a new state; the previous one is left untouched. */
export function step(prev: GameState, input: SkiInput, dtMs: number): GameState {
  const fx: Fx[] = [];
  const t = prev.t + dtMs;
  const p: Skier = { ...prev.player };
  const s: GameState = { ...prev, t, player: p, fx, npcs: prev.npcs.map((n) => ({ ...n })) };
  if (prev.status !== 'play') return s;
  const sec = dtMs / 1000;
  const crashed = isCrashed(p, t);

  if (!crashed) {
    if (p.air > 0) airControl(p, input, fx);
    else groundControl(p, input, fx);
  }
  if (crashed) p.speed = 0;
  else if (p.air <= 0) updateSpeed(p, sec);

  const [dx, dy] = headingDir(p.heading);
  p.x += dx * p.speed * sec;
  p.y += dy * p.speed * sec;

  if (p.air > 0) {
    p.air = Math.max(0, p.air - dtMs);
    if (p.trickMs > 0) {
      p.trickMs = Math.max(0, p.trickMs - dtMs);
      if (p.trickMs === 0) p.trick = 0;
    }
    if (p.air === 0) {
      p.airTotal = 0;
      if (p.trickMs > 0) crash(p, t, fx, p.touch ?? 'landing');
      else {
        p.style += p.pending;
        p.pending = 0;
        p.tricks = 0;
        fx.push('land');
      }
    }
  }

  const row = Math.floor(p.y / CHUNK);
  while (s.npcRow < row + 2) spawnNpcs(s, ++s.npcRow);
  moveNpcs(s, t, dtMs);
  if (p.air <= 0 && !isCrashed(p, t)) collide(s, p, t, fx);
  if (s.course.finishY !== null) checkGates(s, p, t, fx);
  moveBeast(s, p, dtMs, fx);
  return s;
}

// ---------- scores ----------

export const distanceM = (p: Skier) => Math.max(0, Math.floor(p.y / PX_PER_M));
export const speedKmh = (p: Skier) => Math.round((p.speed / PX_PER_M) * 3.6);
/** Slalom time including penalties, ms. */
export const raceTime = (s: GameState) => (s.status === 'play' ? s.t : s.endT) + s.penalty;
