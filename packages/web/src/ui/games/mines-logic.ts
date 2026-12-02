/**
 * Mine Hunt rules, without any DOM. Boards are immutable: every move returns a new board (or the same
 * one when nothing changed), so the UI can keep a board in state and multiplayer can replay moves.
 */

export type Status = 'ready' | 'playing' | 'won' | 'lost';

export interface Cell {
  mine: boolean;
  /** Mines among the 8 neighbours. */
  adj: number;
  open: boolean;
  flag: boolean;
}

export interface Board {
  w: number;
  h: number;
  mines: number;
  /** Row-major, index = y * w + x. */
  cells: Cell[];
  status: Status;
  /** Index of the mine that went off, or -1. */
  exploded: number;
}

export type LevelId = 'beginner' | 'intermediate' | 'expert';
export interface Level {
  id: LevelId;
  name: string;
  w: number;
  h: number;
  mines: number;
}
export const LEVELS: Level[] = [
  { id: 'beginner', name: 'Beginner', w: 9, h: 9, mines: 10 },
  { id: 'intermediate', name: 'Intermediate', w: 16, h: 16, mines: 40 },
  { id: 'expert', name: 'Expert', w: 30, h: 16, mines: 99 },
];

/** Seeded PRNG (mulberry32): the same seed always gives the same sequence in [0, 1). */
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

/** Indices of the (up to 8) cells around index i. */
export function neighbours(b: Pick<Board, 'w' | 'h'>, i: number): number[] {
  const x = i % b.w;
  const y = (i - x) / b.w;
  const out: number[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < b.w && ny < b.h) out.push(ny * b.w + nx);
    }
  }
  return out;
}

/** A board before the first click: no mines placed yet. */
export function emptyBoard(w: number, h: number, mines: number): Board {
  const cells: Cell[] = [];
  for (let i = 0; i < w * h; i++) cells.push({ mine: false, adj: 0, open: false, flag: false });
  return { w, h, mines: Math.min(mines, w * h - 1), cells, status: 'ready', exploded: -1 };
}

/**
 * Lays the mines, keeping (safeX, safeY) and its neighbours clear (only the cell itself when the board is
 * too crowded for that), then opens the safe cell. Deterministic for a given rng.
 */
export function createBoard(w: number, h: number, mines: number, safeX: number, safeY: number, rng: () => number): Board {
  const b = emptyBoard(w, h, mines);
  const safe = safeY * w + safeX;
  const around = new Set([safe, ...neighbours(b, safe)]);
  let pool = b.cells.map((_, i) => i).filter((i) => !around.has(i));
  if (pool.length < b.mines) pool = b.cells.map((_, i) => i).filter((i) => i !== safe);
  // Partial Fisher-Yates: the first `mines` entries of the pool become mines.
  for (let k = 0; k < b.mines; k++) {
    const j = k + Math.floor(rng() * (pool.length - k));
    [pool[k], pool[j]] = [pool[j], pool[k]];
    b.cells[pool[k]].mine = true;
  }
  b.cells.forEach((c, i) => {
    c.adj = neighbours(b, i).filter((n) => b.cells[n].mine).length;
  });
  b.status = 'playing';
  return reveal(b, safeX, safeY);
}

function copy(b: Board): Board {
  return { ...b, cells: b.cells.map((c) => ({ ...c })) };
}

/** Opens cells starting at the given indices (mutates b), flooding out from zeros. Returns a mine hit or -1. */
function open(b: Board, start: number[]): number {
  const stack = [...start];
  let hit = -1;
  while (stack.length) {
    const i = stack.pop()!;
    const c = b.cells[i];
    if (c.open || c.flag) continue;
    c.open = true;
    if (c.mine) {
      if (hit < 0) hit = i;
      continue;
    }
    if (c.adj === 0) stack.push(...neighbours(b, i));
  }
  return hit;
}

/** Sets won/lost after a move (mutates b). */
function settle(b: Board, hit: number): Board {
  if (hit >= 0) {
    b.status = 'lost';
    b.exploded = hit;
  } else if (checkStatus(b) === 'won') {
    b.status = 'won';
    for (const c of b.cells) if (c.mine) c.flag = true;
  }
  return b;
}

/** Whether every safe cell is open ('won'), a mine is open ('lost'), or play goes on. */
export function checkStatus(b: Board): Status {
  if (b.status === 'ready') return 'ready';
  if (b.cells.some((c) => c.mine && c.open)) return 'lost';
  return b.cells.every((c) => c.mine || c.open) ? 'won' : 'playing';
}

/** Digs (x, y). Flagged and open cells are left alone. Needs a board from createBoard (status 'playing'). */
export function reveal(b: Board, x: number, y: number): Board {
  const i = y * b.w + x;
  const c = b.cells[i];
  if (b.status !== 'playing' || !c || c.open || c.flag) return b;
  const n = copy(b);
  return settle(n, open(n, [i]));
}

/** Puts a flag on, or takes it off, an unopened cell (once the mines are laid). */
export function toggleFlag(b: Board, x: number, y: number): Board {
  const i = y * b.w + x;
  const c = b.cells[i];
  if (b.status !== 'playing' || !c || c.open) return b;
  const n = copy(b);
  n.cells[i].flag = !c.flag;
  return n;
}

/** On an open number whose flags around it match, digs every other neighbour. */
export function chord(b: Board, x: number, y: number): Board {
  const i = y * b.w + x;
  const c = b.cells[i];
  if (b.status !== 'playing' || !c || !c.open || c.adj === 0) return b;
  const around = neighbours(b, i);
  if (around.filter((k) => b.cells[k].flag).length !== c.adj) return b;
  const todo = around.filter((k) => !b.cells[k].open && !b.cells[k].flag);
  if (!todo.length) return b;
  const n = copy(b);
  return settle(n, open(n, todo));
}

/** Mines minus flags (can go negative, like the classic counter). */
export function minesLeft(b: Board): number {
  return b.mines - b.cells.filter((c) => c.flag).length;
}
