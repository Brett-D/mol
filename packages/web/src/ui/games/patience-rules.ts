/**
 * Patience (Klondike) rules and state. Pure and immutable: every action returns a new State whose `prev`
 * points at the state before it, so undo is just `state.prev`.
 */

/** 0 ♠, 1 ♥, 2 ♦, 3 ♣ (same order as cards.tsx). */
export type Suit = 0 | 1 | 2 | 3;
export type DrawMode = 1 | 3;

export interface Card {
  /** 0..51, unique per card: suit * 13 + rank - 1. */
  readonly id: number;
  readonly suit: Suit;
  /** 1 (Ace) .. 13 (King). */
  readonly rank: number;
  readonly up: boolean;
}

/** `t0`..`t6` tableau, `f0`..`f3` foundations, `w` waste, `s` stock. */
export type PileId = `t${number}` | `f${number}` | 'w' | 's';

export interface State {
  readonly seed: number;
  readonly draw: DrawMode;
  readonly tableau: readonly (readonly Card[])[];
  readonly foundations: readonly (readonly Card[])[];
  /** Top of the stock is the last card. */
  readonly stock: readonly Card[];
  /** Top of the waste is the last card. */
  readonly waste: readonly Card[];
  /** How many waste cards from the last draw are still fanned out (draw 3 display). */
  readonly fan: number;
  readonly score: number;
  /** Times the waste has been turned back into the stock. */
  readonly redeals: number;
  readonly moves: number;
  readonly prev: State | null;
}

export const SCORE = { wasteToTableau: 5, toFoundation: 10, flip: 5, foundationToTableau: -15, redeal: -100 } as const;

export const isRed = (s: Suit) => s === 1 || s === 2;

/** Small, fast, seedable PRNG. Returns floats in [0, 1). */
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

export function shuffledDeck(seed: number): Card[] {
  const deck: Card[] = [];
  for (let suit = 0; suit < 4; suit++) for (let rank = 1; rank <= 13; rank++) deck.push({ id: suit * 13 + rank - 1, suit: suit as Suit, rank, up: false });
  const rnd = mulberry32(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Deals a new game. The same seed always gives the same layout. */
export function deal(seed: number, draw: DrawMode = 1): State {
  const deck = shuffledDeck(seed);
  const tableau: Card[][] = [[], [], [], [], [], [], []];
  let n = 0;
  for (let row = 0; row < 7; row++) {
    for (let col = row; col < 7; col++) tableau[col].push({ ...deck[n++], up: col === row });
  }
  return {
    seed: seed >>> 0,
    draw,
    tableau,
    foundations: [[], [], [], []],
    stock: deck.slice(n),
    waste: [],
    fan: 0,
    score: 0,
    redeals: 0,
    moves: 0,
    prev: null,
  };
}

export const top = <T>(a: readonly T[]): T | undefined => a[a.length - 1];

export function pile(s: State, id: PileId): readonly Card[] {
  if (id === 's') return s.stock;
  if (id === 'w') return s.waste;
  const i = Number(id.slice(1));
  return id[0] === 't' ? s.tableau[i] : s.foundations[i];
}

/** Can `card` go on top of tableau pile `dest`? */
export function fitsTableau(card: Card, dest: readonly Card[]): boolean {
  const t = top(dest);
  if (!t) return card.rank === 13;
  return t.up && t.rank === card.rank + 1 && isRed(t.suit) !== isRed(card.suit);
}

/** Can `card` go on foundation pile `dest`? */
export function fitsFoundation(card: Card, dest: readonly Card[]): boolean {
  const t = top(dest);
  if (!t) return card.rank === 1;
  return t.suit === card.suit && t.rank === card.rank - 1;
}

/** Can the cards from `index` to the top of `from` be picked up? */
export function canPick(s: State, from: PileId, index: number): boolean {
  const p = pile(s, from);
  if (index < 0 || index >= p.length || !p[index].up) return false;
  if (from === 's') return false;
  if (from === 'w' || from[0] === 'f') return index === p.length - 1;
  return true;
}

export function canMove(s: State, from: PileId, index: number, to: PileId): boolean {
  if (from === to || to === 's' || to === 'w' || !canPick(s, from, index)) return false;
  const src = pile(s, from);
  const card = src[index];
  if (to[0] === 'f') return index === src.length - 1 && fitsFoundation(card, pile(s, to));
  return fitsTableau(card, pile(s, to));
}

const clamp0 = (n: number) => Math.max(0, n);

/** Moves the cards from `index` up in `from` onto `to`. Returns null if the move is illegal. */
export function move(s: State, from: PileId, index: number, to: PileId): State | null {
  if (!canMove(s, from, index, to)) return null;
  const tableau = s.tableau.slice();
  const foundations = s.foundations.slice();
  let waste = s.waste;
  let fan = s.fan;
  const src = pile(s, from);
  const run = src.slice(index);
  const rest = src.slice(0, index);
  let delta = 0;

  if (from === 'w') {
    waste = rest;
    fan = Math.min(waste.length, Math.max(1, fan - 1));
  } else if (from[0] === 'f') {
    foundations[Number(from.slice(1))] = rest;
  } else {
    const t = top(rest);
    if (t && !t.up) {
      rest[rest.length - 1] = { ...t, up: true };
      delta += SCORE.flip;
    }
    tableau[Number(from.slice(1))] = rest;
  }

  const di = Number(to.slice(1));
  if (to[0] === 'f') {
    foundations[di] = [...s.foundations[di], ...run];
    if (from[0] !== 'f') delta += SCORE.toFoundation;
  } else {
    tableau[di] = [...s.tableau[di], ...run];
    if (from === 'w') delta += SCORE.wasteToTableau;
    else if (from[0] === 'f') delta += SCORE.foundationToTableau;
  }

  return { ...s, tableau, foundations, waste, fan, score: clamp0(s.score + delta), moves: s.moves + 1, prev: s };
}

/** Turns cards from the stock onto the waste, or turns the waste back over when the stock is empty. */
export function drawStock(s: State): State | null {
  if (s.stock.length) {
    const n = Math.min(s.draw, s.stock.length);
    const drawn = s.stock.slice(-n).reverse().map((c) => ({ ...c, up: true }));
    return { ...s, stock: s.stock.slice(0, -n), waste: [...s.waste, ...drawn], fan: n, moves: s.moves + 1, prev: s };
  }
  if (!s.waste.length) return null;
  const redeals = s.redeals + 1;
  // Free passes: one in Draw 1, three in Draw 3.
  const penalty = redeals >= (s.draw === 1 ? 1 : 3) ? SCORE.redeal : 0;
  const stock = s.waste
    .slice()
    .reverse()
    .map((c) => ({ ...c, up: false }));
  return { ...s, stock, waste: [], fan: 0, redeals, score: clamp0(s.score + penalty), moves: s.moves + 1, prev: s };
}

export const undo = (s: State): State => s.prev ?? s;

/** Where a double-click/tap sends a card: a foundation if possible, else the best tableau pile. */
export function autoTarget(s: State, from: PileId, index: number): PileId | null {
  if (from[0] === 'f' || !canPick(s, from, index)) return null;
  const src = pile(s, from);
  if (index === src.length - 1) {
    for (let i = 0; i < 4; i++) if (canMove(s, from, index, `f${i}`)) return `f${i}`;
  }
  let empty: PileId | null = null;
  // Moving a King that already sits at the bottom of a column to another empty column is pointless.
  const kingAtBottom = from[0] === 't' && index === 0;
  for (let k = 1; k <= 7; k++) {
    // Start looking right of the source column so repeated taps cycle through the options.
    const i = from[0] === 't' ? (Number(from.slice(1)) + k) % 7 : k - 1;
    const to: PileId = `t${i}`;
    if (!canMove(s, from, index, to)) continue;
    if (s.tableau[i].length) return to;
    if (!kingAtBottom) empty ??= to;
  }
  return empty;
}

export function autoMove(s: State, from: PileId, index: number): State | null {
  const to = autoTarget(s, from, index);
  return to ? move(s, from, index, to) : null;
}

export const isWon = (s: State) => s.foundations.reduce((n, f) => n + f.length, 0) === 52;

/** One card that can go to a foundation right now (tableau tops first, then the waste). */
function foundationStep(s: State): State | null {
  const sources: PileId[] = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 'w'];
  for (const from of sources) {
    const p = pile(s, from);
    if (!p.length) continue;
    for (let i = 0; i < 4; i++) {
      const next = move(s, from, p.length - 1, `f${i}`);
      if (next) return next;
    }
  }
  return null;
}

/**
 * The states that finish the game automatically, one card (or one draw) at a time.
 * Empty unless every tableau card is face up and playing everything to the foundations actually wins.
 */
export function autoFinishSteps(s: State): State[] {
  if (isWon(s) || s.tableau.some((p) => p.some((c) => !c.up))) return [];
  const steps: State[] = [];
  let cur = s;
  let idle = 0;
  while (!isWon(cur)) {
    const next = foundationStep(cur);
    if (next) {
      idle = 0;
    } else {
      // Nothing playable: turn the stock. Give up after a full cycle without progress.
      const total = cur.stock.length + cur.waste.length;
      if (!total || idle > total + 1) return [];
      const drawn = drawStock(cur);
      if (!drawn) return [];
      idle++;
      steps.push(drawn);
      cur = drawn;
      continue;
    }
    steps.push(next);
    cur = next;
  }
  return steps;
}

export const canAutoFinish = (s: State) => autoFinishSteps(s).length > 0;
