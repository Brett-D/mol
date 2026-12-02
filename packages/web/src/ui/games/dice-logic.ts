/**
 * Five Dice rules, with no UI: scoring, turns, and verifiably fair rolls.
 *
 * Fair rolls: for every roll each player who's here picks a random 32-byte secret and broadcasts
 * sha256(secret). Once all commitments are in, everyone reveals their secret. The dice come from
 * sha256(secrets in player order + turn number + roll index), mapped to 1–6 without modulo bias.
 * Nobody, including the roller, can choose the outcome, and everyone can check it.
 */

export const CATS = ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes', 'three', 'four', 'full', 'short', 'long', 'five', 'any'] as const;
export type Cat = (typeof CATS)[number];
export const UPPER: readonly Cat[] = CATS.slice(0, 6);
export const LOWER: readonly Cat[] = CATS.slice(6);

export const CAT_NAMES: Record<Cat, string> = {
  ones: 'Ones',
  twos: 'Twos',
  threes: 'Threes',
  fours: 'Fours',
  fives: 'Fives',
  sixes: 'Sixes',
  three: 'Three Alike',
  four: 'Four Alike',
  full: 'Full House',
  short: 'Short Run',
  long: 'Long Run',
  five: 'High Five',
  any: 'Anything',
};

export const CAT_HINTS: Record<Cat, string> = {
  ones: 'Add up the 1s',
  twos: 'Add up the 2s',
  threes: 'Add up the 3s',
  fours: 'Add up the 4s',
  fives: 'Add up the 5s',
  sixes: 'Add up the 6s',
  three: 'At least three the same: sum of all dice',
  four: 'At least four the same: sum of all dice',
  full: 'Three of one and two of another: 25',
  short: 'Four in a row: 30',
  long: 'Five in a row: 40',
  five: 'All five the same: 50',
  any: 'Any dice: sum of all dice',
};

export const ROUNDS = 13;
export const MAX_ROLLS = 3;
export const UPPER_TARGET = 63;
export const UPPER_BONUS = 35;
export const FIVE_BONUS = 100;
export const STEP_MS = 10_000;
export const DROP_MS = 60_000;

export type Card = Partial<Record<Cat, number>>;

const counts = (dice: number[]) => {
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) c[d]++;
  return c;
};
const sum = (dice: number[]) => dice.reduce((a, b) => a + b, 0);
const hasRun = (dice: number[], len: number) => {
  const has = new Set(dice);
  for (let s = 1; s + len - 1 <= 6; s++) {
    let ok = true;
    for (let k = s; k < s + len; k++) ok &&= has.has(k);
    if (ok) return true;
  }
  return false;
};

export const isFiveAlike = (dice: number[]) => dice.length === 5 && dice.every((d) => d === dice[0]);

/** Five alike with the High Five box already filled: the dice count as a joker. */
export const jokerActive = (card: Card, dice: number[]) => isFiveAlike(dice) && card.five !== undefined;

/** What the dice score in a category, without joker rules. */
export function rawScore(cat: Cat, dice: number[]): number {
  const c = counts(dice);
  const upper = UPPER.indexOf(cat);
  if (upper >= 0) return c[upper + 1] * (upper + 1);
  switch (cat) {
    case 'three':
      return c.some((n) => n >= 3) ? sum(dice) : 0;
    case 'four':
      return c.some((n) => n >= 4) ? sum(dice) : 0;
    case 'full':
      return c.includes(3) && c.includes(2) ? 25 : 0;
    case 'short':
      return hasRun(dice, 4) ? 30 : 0;
    case 'long':
      return hasRun(dice, 5) ? 40 : 0;
    case 'five':
      return isFiveAlike(dice) ? 50 : 0;
    default:
      return sum(dice);
  }
}

/** What the dice would score in a category for this card (joker rules included). */
export function scoreFor(cat: Cat, dice: number[], card: Card): number {
  if (jokerActive(card, dice)) {
    if (cat === 'full') return 25;
    if (cat === 'short') return 30;
    if (cat === 'long') return 40;
  }
  return rawScore(cat, dice);
}

/**
 * Categories you may take. Joker rules: with five alike and High Five already filled, you must use
 * the matching upper box if it's open; otherwise any open lower box (at full value); otherwise any
 * open upper box.
 */
export function legalCats(card: Card, dice: number[]): Cat[] {
  const open = CATS.filter((c) => card[c] === undefined);
  if (!jokerActive(card, dice)) return open;
  const upper = UPPER[dice[0] - 1];
  if (open.includes(upper)) return [upper];
  const lower = open.filter((c) => LOWER.includes(c));
  return lower.length ? lower : open;
}

/** Scores the dice in a category. `extra` counts extra high fives (+100 each). null = not allowed. */
export function takeCat(card: Card, extra: number, cat: Cat, dice: number[]): { card: Card; extra: number } | null {
  if (!legalCats(card, dice).includes(cat)) return null;
  const bonus = isFiveAlike(dice) && card.five === 50 ? 1 : 0;
  return { card: { ...card, [cat]: scoreFor(cat, dice, card) }, extra: extra + bonus };
}

export function totals(card: Card, extra = 0) {
  const upper = UPPER.reduce((a, c) => a + (card[c] ?? 0), 0);
  const bonus = upper >= UPPER_TARGET ? UPPER_BONUS : 0;
  const lower = LOWER.reduce((a, c) => a + (card[c] ?? 0), 0);
  const fiveBonus = extra * FIVE_BONUS;
  return { upper, bonus, lower, fiveBonus, total: upper + bonus + lower + fiveBonus };
}

// ---- Fair rolls ----

const toHex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const isHex64 = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export function randomSecret(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function commitOf(secret: string): Promise<string> {
  return toHex(await sha256(hexToBytes(secret)));
}

export async function checkReveal(secret: unknown, commit: unknown): Promise<boolean> {
  return isHex64(secret) && isHex64(commit) && (await commitOf(secret)) === commit;
}

/** One hash byte → a die, rejecting 252–255 so each face is exactly equally likely (252 = 6 × 42). */
export const faceFromByte = (b: number): number | null => (b < 252 ? (b % 6) + 1 : null);

/** `count` dice from the players' secrets (in player order), the turn number and the roll index. */
export async function deriveDice(secrets: string[], turnNo: number, rollIdx: number, count: number): Promise<number[]> {
  const tail = new TextEncoder().encode(`|${turnNo}|${rollIdx}`);
  const parts = secrets.map(hexToBytes);
  const input = new Uint8Array(parts.reduce((a, p) => a + p.length, 0) + tail.length);
  let at = 0;
  for (const p of parts) {
    input.set(p, at);
    at += p.length;
  }
  input.set(tail, at);
  let h = await sha256(input);
  const out: number[] = [];
  while (out.length < count) {
    for (const b of h) {
      const f = faceFromByte(b);
      if (f !== null) out.push(f);
      if (out.length === count) break;
    }
    if (out.length < count) h = await sha256(h);
  }
  return out;
}

/** The new dice: held dice stay, the others take the rolled values in order. */
export function fillDice(prev: number[], held: boolean[], values: number[]): number[] {
  let k = 0;
  return prev.map((d, i) => (held[i] ? d : values[k++]));
}

export interface DiceRoll {
  id: string;
  turnNo: number;
  /** 1–3 within the turn. */
  idx: number;
  prev: number[];
  held: boolean[];
  /** Players taking part (here when the roll started), in player order. */
  parts: string[];
  commits: Record<string, string>;
  reveals: Record<string, string>;
  stage: 'commit' | 'reveal' | 'done';
  /** Players skipped because they didn't commit or reveal in time. */
  skipped: string[];
  dice?: number[];
}

/** The dice a roll produces from the reveals it has (everyone who revealed, in player order). */
export async function rollResult(roll: DiceRoll, order: string[]): Promise<number[]> {
  const secrets = order.filter((id) => roll.reveals[id] !== undefined).map((id) => roll.reveals[id]);
  const values = await deriveDice(secrets, roll.turnNo, roll.idx, roll.held.filter((h) => !h).length);
  return fillDice(roll.prev, roll.held, values);
}

/** Anyone can check a finished roll: every reveal matches its commitment and the dice follow from them. */
export async function verifyRoll(roll: DiceRoll, order: string[]): Promise<{ ok: boolean; reason?: string }> {
  const ids = order.filter((id) => roll.reveals[id] !== undefined);
  if (!ids.length) return { ok: false, reason: 'Nobody revealed a secret.' };
  for (const id of ids) {
    if (!(await checkReveal(roll.reveals[id], roll.commits[id]))) return { ok: false, reason: 'A secret did not match its commitment.' };
  }
  const want = await rollResult(roll, order);
  if (!roll.dice || roll.dice.length !== 5 || roll.dice.some((d, i) => d !== want[i])) return { ok: false, reason: "The dice don't match the secrets." };
  return { ok: true };
}

// ---- Game state ----

export type LogLine = [who: string, text: string];

export interface DiceState {
  v: number;
  /** Time left on the current step's clock when this state was sent, in ms. */
  left: number | null;
  players: string[];
  dropped: string[];
  round: number;
  /** Index into players. */
  turn: number;
  /** Counts every turn of the game (used in the dice hash). */
  turnNo: number;
  rolls: number;
  dice: number[];
  held: boolean[];
  cards: Record<string, Card>;
  extra: Record<string, number>;
  roll: DiceRoll | null;
  phase: 'play' | 'done';
  log: LogLine[];
}

const LOG_MAX = 30;
const addLog = (st: DiceState, who: string, text: string): LogLine[] => [...st.log, [who, text] as LogLine].slice(-LOG_MAX);

export function newDiceGame(players: string[]): DiceState {
  return {
    v: 0,
    left: null,
    players: [...players],
    dropped: [],
    round: 1,
    turn: 0,
    turnNo: 1,
    rolls: 0,
    dice: [1, 2, 3, 4, 5],
    held: [false, false, false, false, false],
    cards: Object.fromEntries(players.map((p) => [p, {}])),
    extra: Object.fromEntries(players.map((p) => [p, 0])),
    roll: null,
    phase: 'play',
    log: [],
  };
}

export const activeOf = (st: DiceState) => st.players.filter((p) => !st.dropped.includes(p));
export const currentPlayer = (st: DiceState) => st.players[st.turn] ?? '';
export const rolling = (st: DiceState) => !!st.roll && st.roll.stage !== 'done';

/** Next player still in the game; a new round when it wraps; the end after the last round. */
export function advanceTurn(st: DiceState): DiceState {
  const n = st.players.length;
  const base = { ...st, rolls: 0, held: [false, false, false, false, false], roll: null, turnNo: st.turnNo + 1 };
  if (activeOf(st).length < 2) return { ...base, phase: 'done' };
  for (let k = 1; k <= n; k++) {
    const i = (st.turn + k) % n;
    if (st.dropped.includes(st.players[i])) continue;
    const round = i <= st.turn ? st.round + 1 : st.round;
    if (round > ROUNDS) return { ...base, phase: 'done' };
    return { ...base, turn: i, round };
  }
  return { ...base, phase: 'done' };
}

export function toggleHold(st: DiceState, i: number): DiceState | null {
  if (st.phase !== 'play' || st.rolls < 1 || st.rolls >= MAX_ROLLS || rolling(st) || i < 0 || i > 4) return null;
  const held = st.held.slice();
  held[i] = !held[i];
  return { ...st, held };
}

export function scoreTurn(st: DiceState, cat: Cat): DiceState | null {
  const id = currentPlayer(st);
  if (st.phase !== 'play' || st.rolls < 1 || rolling(st) || !CATS.includes(cat)) return null;
  const r = takeCat(st.cards[id] ?? {}, st.extra[id] ?? 0, cat, st.dice);
  if (!r) return null;
  const got = r.card[cat] ?? 0;
  const bonus = r.extra > (st.extra[id] ?? 0) ? ` (+${FIVE_BONUS} extra High Five)` : '';
  const next = { ...st, cards: { ...st.cards, [id]: r.card }, extra: { ...st.extra, [id]: r.extra } };
  return advanceTurn({ ...next, log: addLog(next, id, `took ${got} in ${CAT_NAMES[cat]}${bonus}`) });
}

/** The roller starts a roll with the players who are here. */
export function startRoll(st: DiceState, parts: string[], id: string): DiceState | null {
  if (st.phase !== 'play' || st.rolls >= MAX_ROLLS || rolling(st)) return null;
  const held = st.rolls === 0 ? [false, false, false, false, false] : st.held.slice();
  const order = st.players.filter((p) => parts.includes(p) && !st.dropped.includes(p));
  const roll: DiceRoll = { id, turnNo: st.turnNo, idx: st.rolls + 1, prev: st.dice.slice(), held, parts: order, commits: {}, reveals: {}, stage: 'commit', skipped: [] };
  return { ...st, held, roll };
}

export function addCommit(st: DiceState, from: string, rid: unknown, h: unknown): DiceState | null {
  const r = st.roll;
  if (!r || r.id !== rid || r.stage !== 'commit' || !r.parts.includes(from) || r.commits[from] || !isHex64(h)) return null;
  return { ...st, roll: { ...r, commits: { ...r.commits, [from]: h } } };
}

export const allCommitted = (r: DiceRoll) => r.parts.every((p) => r.commits[p]);
export const allRevealed = (r: DiceRoll) => r.parts.every((p) => r.reveals[p] !== undefined);

/** Everyone committed (or time ran out): players who didn't commit are skipped, and reveals start. */
export function toReveal(st: DiceState): DiceState {
  const r = st.roll;
  if (!r || r.stage !== 'commit') return st;
  const missing = r.parts.filter((p) => !r.commits[p]);
  let log = st.log;
  for (const p of missing) log = addLog({ ...st, log }, p, "didn't commit in time and was skipped for this roll");
  return { ...st, log, roll: { ...r, parts: r.parts.filter((p) => r.commits[p]), skipped: [...r.skipped, ...missing], stage: 'reveal' } };
}

/** Records a reveal. Check it with checkReveal first. */
export function addReveal(st: DiceState, from: string, rid: unknown, secret: string): DiceState | null {
  const r = st.roll;
  if (!r || r.id !== rid || r.stage !== 'reveal' || !r.parts.includes(from) || r.reveals[from] !== undefined) return null;
  return { ...st, roll: { ...r, reveals: { ...r.reveals, [from]: secret } } };
}

/** All reveals are in (or time ran out): work out the dice. */
export async function completeRoll(st: DiceState): Promise<DiceState> {
  const r = st.roll;
  if (!r || r.stage !== 'reveal') return st;
  const missing = r.parts.filter((p) => r.reveals[p] === undefined);
  let log = st.log;
  for (const p of missing) log = addLog({ ...st, log }, p, "didn't reveal in time and was skipped for this roll");
  if (!Object.keys(r.reveals).length) return { ...st, log: addLog({ ...st, log }, currentPlayer(st), 'needs to roll again (no secrets were revealed)'), roll: null };
  const dice = await rollResult(r, st.players);
  const roll: DiceRoll = { ...r, stage: 'done', dice, skipped: [...r.skipped, ...missing] };
  return { ...st, log, roll, dice, rolls: st.rolls + 1 };
}

/** The roller is away: their turn passes. */
export function skipTurn(st: DiceState): DiceState {
  if (st.phase !== 'play') return st;
  const who = currentPlayer(st);
  return advanceTurn({ ...st, log: addLog(st, who, "was away, so their turn passed") });
}

/** Gone for a minute: out of the game. */
export function dropDicePlayer(st: DiceState, id: string): DiceState {
  if (!st.players.includes(id) || st.dropped.includes(id) || st.phase !== 'play') return st;
  const next = { ...st, dropped: [...st.dropped, id], log: addLog(st, id, 'left the game') };
  if (activeOf(next).length < 2) return { ...next, roll: null, phase: 'done' };
  if (currentPlayer(st) === id) return advanceTurn(next);
  const r = next.roll;
  if (r && r.stage !== 'done' && r.parts.includes(id) && r.reveals[id] === undefined) {
    // They can't answer any more: skipped for this roll.
    return { ...next, roll: { ...r, parts: r.parts.filter((p) => p !== id), skipped: [...r.skipped, id] } };
  }
  return next;
}

export function diceRanking(st: DiceState): { id: string; score: number }[] {
  return st.players.map((id) => ({ id, score: totals(st.cards[id] ?? {}, st.extra[id] ?? 0).total })).sort((a, b) => b.score - a.score);
}

export function isDiceState(x: unknown): x is DiceState {
  const s = x as DiceState;
  return (
    !!s &&
    typeof s === 'object' &&
    typeof s.v === 'number' &&
    Array.isArray(s.players) &&
    s.players.every((p) => typeof p === 'string') &&
    Array.isArray(s.dropped) &&
    Array.isArray(s.dice) &&
    s.dice.length === 5 &&
    Array.isArray(s.held) &&
    !!s.cards &&
    typeof s.cards === 'object' &&
    !!s.extra &&
    Array.isArray(s.log) &&
    (s.phase === 'play' || s.phase === 'done')
  );
}
