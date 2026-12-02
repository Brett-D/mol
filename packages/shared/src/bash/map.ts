// Bachelor Bash: tile maps, collision, ray casting and the mob flow field.
import type { PickupKind } from './defs.ts';
import { PERFORMER_ORDER, type PerformerKind } from './defs.ts';

/** Wall characters; a wall's texture index is its position here + 1. */
export const WALL_CHARS = '#WGCNRKEHTXD';
export const WALL_NAMES = ['wallpaper', 'wood', 'glass', 'curtain', 'neon', 'marble', 'bar', 'elevator', 'hedge', 'tiki', 'brick', 'djbooth'] as const;
/** Floor textures. */
export const FLOOR_NAMES = ['carpet', 'deck', 'marble', 'water', 'stage', 'wood', 'tile'] as const;
export const F_CARPET = 0;
export const F_DECK = 1;
export const F_WATER = 3;
export const F_STAGE = 4;
const FLOOR_CHARS: Record<string, number> = { ',': 2, '~': 3, _: 4, ':': 5, '-': 6 };
const PICKUP_CHARS: Record<string, PickupKind> = {
  r: 'beer',
  x: 'bomb',
  k: 'whiskey',
  q: 'tequila',
  w: 'water',
  z: 'pizza',
  $: 'cash',
  '2': 'w1',
  '3': 'w2',
  '4': 'w3',
  '5': 'w4',
  u: 'pu',
};
export type DecorKind = 'palm' | 'flamingo' | 'lounger' | 'throne';
const DECOR_CHARS: Record<string, { kind: DecorKind; solid: boolean }> = {
  p: { kind: 'palm', solid: true },
  f: { kind: 'flamingo', solid: false },
  l: { kind: 'lounger', solid: false },
};

export interface Pt {
  x: number;
  y: number;
}

export interface GameMap {
  id: string;
  name: string;
  w: number;
  h: number;
  outdoor: boolean;
  /** 0 = open, else wall texture index (1-based into WALL_NAMES). */
  wall: Uint8Array;
  floor: Uint8Array;
  spawns: [Pt[], Pt[]];
  mobSpawns: Pt[];
  bachelor: Pt | null;
  performers: (Pt & { kind: PerformerKind })[];
  pickups: (Pt & { kind: PickupKind })[];
  decor: (Pt & { kind: DecorKind; solid: boolean })[];
  /** Steps to the Bachelor for every tile (-1 = unreachable/wall). */
  flow: Int16Array;
  /** Tiles nobody can stand in the middle of: walls and solid decor (palms). The throne's tile is the mobs' goal, so it isn't. */
  blocked: Uint8Array;
}

export function parseMap(id: string, name: string, rows: string[], opts: { outdoor: boolean }): GameMap {
  const h = rows.length;
  const w = rows[0].length;
  const defFloor = opts.outdoor ? F_DECK : F_CARPET;
  const m: GameMap = {
    id,
    name,
    w,
    h,
    outdoor: opts.outdoor,
    wall: new Uint8Array(w * h),
    floor: new Uint8Array(w * h),
    spawns: [[], []],
    mobSpawns: [],
    bachelor: null,
    performers: [],
    pickups: [],
    decor: [],
    flow: new Int16Array(w * h).fill(-1),
    blocked: new Uint8Array(w * h),
  };
  let perf = 0;
  rows.forEach((row, y) => {
    if (row.length !== w) throw new Error(`map ${id}: row ${y} is ${row.length} wide, expected ${w}`);
    for (let x = 0; x < w; x++) {
      const c = row[x];
      const i = y * w + x;
      const at = { x: x + 0.5, y: y + 0.5 };
      const wi = WALL_CHARS.indexOf(c);
      m.floor[i] = defFloor;
      if (wi >= 0) {
        m.wall[i] = wi + 1;
        continue;
      }
      if (c in FLOOR_CHARS) m.floor[i] = FLOOR_CHARS[c];
      else if (c === 'a') m.spawns[0].push(at);
      else if (c === 'b') m.spawns[1].push(at);
      else if (c === 'm') m.mobSpawns.push(at);
      else if (c === 'B') m.bachelor = at;
      else if (c === 'P') {
        m.floor[i] = F_STAGE;
        m.performers.push({ ...at, kind: PERFORMER_ORDER[perf++ % PERFORMER_ORDER.length] });
      } else if (c in PICKUP_CHARS) m.pickups.push({ ...at, kind: PICKUP_CHARS[c] });
      else if (c in DECOR_CHARS) {
        if (c === 'f') m.floor[i] = F_WATER;
        m.decor.push({ ...at, ...DECOR_CHARS[c] });
      } else if (c !== '.') throw new Error(`map ${id}: unknown tile '${c}' at ${x},${y}`);
    }
  });
  for (let x = 0; x < w; x++) if (!m.wall[x] || !m.wall[(h - 1) * w + x]) throw new Error(`map ${id}: open edge at column ${x}`);
  for (let y = 0; y < h; y++) if (!m.wall[y * w] || !m.wall[y * w + w - 1]) throw new Error(`map ${id}: open edge at row ${y}`);
  // Markers (spawns, pickups...) take the floor around them, so they don't show as carpet patches on
  // marble or wood. Never water, which would slow people down.
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const c = row[x];
      if (WALL_CHARS.includes(c) || c in FLOOR_CHARS || c === '.' || c === 'P' || c === 'f') continue;
      const count = new Map<number, number>();
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const n = rows[y + dy]?.[x + dx];
        if (n === undefined || WALL_CHARS.includes(n)) continue;
        const f = m.floor[(y + dy) * w + x + dx];
        if (f !== F_WATER) count.set(f, (count.get(f) ?? 0) + 1);
      }
      let best = -1;
      for (const [f, k] of count) if (best < 0 || k > (count.get(best) ?? 0)) best = f;
      if (best >= 0) m.floor[y * w + x] = best;
    }
  });
  for (let i = 0; i < w * h; i++) m.blocked[i] = m.wall[i] ? 1 : 0;
  for (const d of m.decor) if (d.solid) m.blocked[Math.floor(d.y) * w + Math.floor(d.x)] = 1;
  if (m.bachelor) m.decor.push({ ...m.bachelor, kind: 'throne', solid: true });
  computeFlow(m);
  return m;
}

export function isWall(m: GameMap, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return true;
  return m.wall[ty * m.w + tx] !== 0;
}

/** Walls and solid decor, for path finding (movement itself uses exact circles). */
export function isBlocked(m: GameMap, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return true;
  return m.blocked[ty * m.w + tx] !== 0;
}

export function floorAt(m: GameMap, x: number, y: number): number {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return 0;
  return m.floor[ty * m.w + tx];
}

const DECOR_R = 0.3;

function blocked(m: GameMap, x: number, y: number, r: number): boolean {
  const x0 = Math.floor(x - r);
  const x1 = Math.floor(x + r);
  const y0 = Math.floor(y - r);
  const y1 = Math.floor(y + r);
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      if (!isWall(m, tx, ty)) continue;
      // Circle vs tile square.
      const cx = Math.max(tx, Math.min(x, tx + 1));
      const cy = Math.max(ty, Math.min(y, ty + 1));
      if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
    }
  for (const d of m.decor) if (d.solid && (x - d.x) ** 2 + (y - d.y) ** 2 < (r + DECOR_R) ** 2) return true;
  return false;
}

/** Moves a circle by (dx, dy), sliding along walls. Returns the new position. */
export function slide(m: GameMap, x: number, y: number, dx: number, dy: number, r: number): Pt {
  // Sub-step long moves so dashes can't tunnel through thin walls.
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (r * 0.9)));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    if (!blocked(m, x + sx, y, r)) x += sx;
    if (!blocked(m, x, y + sy, r)) y += sy;
  }
  return { x, y };
}

export interface RayHit {
  /** Perpendicular distance (for rendering) and true distance along the ray. */
  perp: number;
  dist: number;
  tile: number;
  /** 0: hit an x-side (vertical wall line), 1: y-side. */
  side: number;
  /** Texture coordinate along the wall 0..1. */
  u: number;
  tx: number;
  ty: number;
}

/** DDA ray cast. (dx, dy) need not be normalised; `dist` is in units of the ray length. */
export function castRay(m: GameMap, ox: number, oy: number, dx: number, dy: number, maxD: number, out: RayHit): RayHit {
  let mx = Math.floor(ox);
  let my = Math.floor(oy);
  const ddx = dx === 0 ? 1e30 : Math.abs(1 / dx);
  const ddy = dy === 0 ? 1e30 : Math.abs(1 / dy);
  const stepX = dx < 0 ? -1 : 1;
  const stepY = dy < 0 ? -1 : 1;
  let sdx = dx < 0 ? (ox - mx) * ddx : (mx + 1 - ox) * ddx;
  let sdy = dy < 0 ? (oy - my) * ddy : (my + 1 - oy) * ddy;
  let side = 0;
  let d = 0;
  for (let i = 0; i < 256; i++) {
    if (sdx < sdy) {
      d = sdx;
      sdx += ddx;
      mx += stepX;
      side = 0;
    } else {
      d = sdy;
      sdy += ddy;
      my += stepY;
      side = 1;
    }
    if (d > maxD) break;
    if (isWall(m, mx, my)) {
      out.perp = d;
      out.dist = d;
      out.tile = mx < 0 || my < 0 || mx >= m.w || my >= m.h ? 1 : m.wall[my * m.w + mx];
      out.side = side;
      let u = side === 0 ? oy + d * dy : ox + d * dx;
      u -= Math.floor(u);
      if ((side === 0 && dx > 0) || (side === 1 && dy < 0)) u = 1 - u;
      out.u = u;
      out.tx = mx;
      out.ty = my;
      return out;
    }
  }
  out.perp = out.dist = maxD;
  out.tile = 0;
  out.side = 0;
  out.u = 0;
  out.tx = out.ty = -1;
  return out;
}

const losHit: RayHit = { perp: 0, dist: 0, tile: 0, side: 0, u: 0, tx: 0, ty: 0 };
/** Distance to the first wall along a unit direction (capped at maxD). */
export function wallDist(m: GameMap, ox: number, oy: number, ux: number, uy: number, maxD: number): number {
  return castRay(m, ox, oy, ux, uy, maxD, losHit).dist;
}

export function lineOfSight(m: GameMap, ax: number, ay: number, bx: number, by: number): boolean {
  const d = Math.hypot(bx - ax, by - ay);
  if (d < 1e-6) return true;
  return wallDist(m, ax, ay, (bx - ax) / d, (by - ay) / d, d) >= d - 1e-6;
}

function computeFlow(m: GameMap): void {
  if (!m.bachelor) return;
  const q: number[] = [];
  const start = Math.floor(m.bachelor.y) * m.w + Math.floor(m.bachelor.x);
  m.flow[start] = 0;
  q.push(start);
  for (let h = 0; h < q.length; h++) {
    const i = q[h];
    const x = i % m.w;
    const y = (i - x) / m.w;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (isBlocked(m, nx, ny)) continue;
      const j = ny * m.w + nx;
      if (m.flow[j] >= 0) continue;
      m.flow[j] = m.flow[i] + 1;
      q.push(j);
    }
  }
}

/** Direction a mob at (x, y) should walk to get closer to the Bachelor (unit vector, or 0,0 at the goal). */
export function flowDir(m: GameMap, x: number, y: number): Pt {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  const here = m.flow[ty * m.w + tx];
  if (here <= 0 || !m.bachelor) {
    if (!m.bachelor) return { x: 0, y: 0 };
    const d = Math.hypot(m.bachelor.x - x, m.bachelor.y - y) || 1;
    return { x: (m.bachelor.x - x) / d, y: (m.bachelor.y - y) / d };
  }
  let best = here;
  let bx = 0;
  let by = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = tx + dx;
      const ny = ty + dy;
      if (isBlocked(m, nx, ny)) continue;
      // No corner cutting.
      if (dx && dy && (isBlocked(m, tx + dx, ty) || isBlocked(m, tx, ty + dy))) continue;
      const f = m.flow[ny * m.w + nx];
      if (f >= 0 && f < best) {
        best = f;
        bx = dx;
        by = dy;
      }
    }
  // Aim for the centre of the next tile so mobs don't scrape along walls.
  const gx = tx + bx + 0.5 - x;
  const gy = ty + by + 0.5 - y;
  const d = Math.hypot(gx, gy) || 1;
  return { x: gx / d, y: gy / d };
}
