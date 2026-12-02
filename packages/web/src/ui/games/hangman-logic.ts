/**
 * Hangman rules, with no UI. The picker's word never leaves their device until the round ends:
 * they publish a commitment sha256(salt + word) and the pattern, answer each guess with the
 * letter's positions, and finally reveal word + salt so everyone can check every answer.
 */

export const MAX_WRONG = 6;
export const TURN_MS = 30_000;
export const PICK_MS = 120_000;
export const NEXT_MS = 6_000;
export const DROP_MS = 60_000;
export const MIN_LEN = 3;
export const MAX_LEN = 30;
export const MAX_HINT = 30;

export interface HmEvent {
  by: string;
  /** A single letter or an attempt to solve the whole word/phrase. */
  t: 'letter' | 'solve';
  g: string;
  /** Where the letter is (picker's answer); empty for a miss or a solve attempt. */
  pos: number[];
  /** Letter found / solve correct (picker's answer). */
  ok: boolean;
}

/** solved: a guesser solved it; revealed: every letter found; hanged: the drawing completed. */
export type RoundEnd = 'solved' | 'revealed' | 'hanged' | 'left' | 'skipped';

export interface HmRound {
  picker: string;
  hint: string;
  commit: string;
  /** '_' for each letter, ' ' for spaces. */
  mask: string;
  log: HmEvent[];
  end?: RoundEnd;
  /** Revealed by the picker when the round ends. */
  word?: string;
  salt?: string;
}

export interface HmState {
  /** Version: everyone adopts the highest one they see. */
  v: number;
  /** Time left on the current clock (pick / turn / next round) when this state was sent, in ms. */
  left: number | null;
  players: string[];
  dropped: string[];
  /** Index of the current round; round r's picker is players[r]. */
  round: number;
  rounds: HmRound[];
  phase: 'pick' | 'play' | 'over' | 'done';
  /** Whose turn it is to guess. */
  turn: string | null;
}

export interface Verify {
  ok: boolean;
  reason?: string;
}

export const normalizeWord = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim();
export const cleanHint = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_HINT);

/** Why a word can't be used, or null if it's fine. */
export function checkWord(raw: string): string | null {
  const w = normalizeWord(raw);
  if (!/^[A-Z ]*$/.test(w)) return 'Use only the letters A to Z and spaces.';
  if (w.length < MIN_LEN) return `Use at least ${MIN_LEN} characters.`;
  if (w.length > MAX_LEN) return `Use at most ${MAX_LEN} characters.`;
  return null;
}

export const maskOf = (word: string) => word.replace(/[A-Z]/g, '_');
export const positions = (word: string, letter: string) => [...word].flatMap((c, i) => (c === letter ? [i] : []));

const toHex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export function randomSalt(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(16)));
}

export const commitWord = (word: string, salt: string) => sha256Hex(salt + word);

/** Checks the picker's revealed word against their commitment and every answer they gave. null = nothing to check. */
export async function verifyRound(r: HmRound): Promise<Verify | null> {
  if (r.end === 'skipped' || !r.end) return null;
  if (r.word === undefined || r.salt === undefined) {
    return r.end === 'left' ? null : { ok: false, reason: 'The picker never showed their word.' };
  }
  const w = r.word;
  if (normalizeWord(w) !== w || checkWord(w)) return { ok: false, reason: 'The word was not valid.' };
  if ((await commitWord(w, r.salt)) !== r.commit) return { ok: false, reason: "The word doesn't match the picker's commitment." };
  if (maskOf(w) !== r.mask) return { ok: false, reason: "The word doesn't fit the blanks shown." };
  for (const e of r.log) {
    if (e.t === 'letter') {
      const real = positions(w, e.g);
      if (real.length !== e.pos.length || real.some((p, i) => p !== e.pos[i]) || e.ok !== real.length > 0) {
        return { ok: false, reason: `The answer for ${e.g} was wrong.` };
      }
    } else if ((normalizeWord(e.g) === w) !== e.ok) {
      return { ok: false, reason: `The answer to "${e.g}" was wrong.` };
    }
  }
  return { ok: true };
}

export interface RoundView {
  /** The mask with found letters filled in. */
  shown: string;
  /** Every letter guessed so far → whether it was in the word. */
  used: Map<string, boolean>;
  wrong: number;
  wrongLetters: string[];
  solvedBy: string | null;
  complete: boolean;
}

export function roundView(r: HmRound): RoundView {
  const shown = [...r.mask];
  const used = new Map<string, boolean>();
  const wrongLetters: string[] = [];
  let wrong = 0;
  let solvedBy: string | null = null;
  for (const e of r.log) {
    if (e.t === 'letter') {
      used.set(e.g, e.pos.length > 0);
      for (const p of e.pos) if (p >= 0 && p < shown.length) shown[p] = e.g;
      if (!e.pos.length) {
        wrong++;
        wrongLetters.push(e.g);
      }
    } else if (e.ok) solvedBy ??= e.by;
    else wrong++;
  }
  return { shown: shown.join(''), used, wrong, wrongLetters, solvedBy, complete: !shown.includes('_') };
}

export function outcome(r: HmRound): RoundEnd | null {
  const v = roundView(r);
  if (v.solvedBy) return 'solved';
  if (v.wrong >= MAX_WRONG) return 'hanged';
  if (v.complete) return 'revealed';
  return null;
}

export const pickerOf = (st: HmState): string => st.players[st.round] ?? '';
export const activePlayers = (st: HmState) => st.players.filter((p) => !st.dropped.includes(p));
export const currentRound = (st: HmState): HmRound | undefined => (st.phase === 'pick' ? undefined : st.rounds[st.round]);

/** Everyone still in the game except this round's picker. */
export const guessersOf = (st: HmState) => activePlayers(st).filter((p) => p !== pickerOf(st));

/** With a single guesser there are no turns or turn clock (a 2-player IM). */
export const isFree = (st: HmState) => guessersOf(st).length <= 1;

/** The next guesser after `after` in player order (or after the picker if null). */
export function nextGuesser(st: HmState, after: string | null): string | null {
  const g = guessersOf(st);
  if (!g.length) return null;
  const n = st.players.length;
  const idx = st.players.indexOf(after ?? pickerOf(st));
  if (idx < 0) return g[0];
  for (let k = 1; k <= n; k++) {
    const p = st.players[(idx + k) % n];
    if (g.includes(p)) return p;
  }
  return g[0];
}

export function canGuess(st: HmState, id: string): boolean {
  return st.phase === 'play' && guessersOf(st).includes(id) && (isFree(st) || st.turn === id);
}

export function newGame(players: string[]): HmState {
  return { v: 0, left: null, players: [...players], dropped: [], round: 0, rounds: [], phase: 'pick', turn: null };
}

/** The picker committed to a word: guessing starts. */
export function beginRound(st: HmState, commit: string, mask: string, hint: string): HmState {
  if (st.phase !== 'pick') return st;
  const r: HmRound = { picker: pickerOf(st), hint: cleanHint(hint), commit, mask, log: [] };
  const rounds = st.rounds.slice(0, st.round).concat([r]);
  const next: HmState = { ...st, rounds, phase: 'play', turn: null };
  return { ...next, turn: nextGuesser(next, null) };
}

function afterEvent(st: HmState, ev: HmEvent, word: string, salt: string): HmState {
  const cur = st.rounds[st.round];
  const r: HmRound = { ...cur, log: [...cur.log, ev] };
  const rounds = st.rounds.slice();
  const end = outcome(r);
  if (end) {
    rounds[st.round] = { ...r, end, word, salt };
    return { ...st, rounds, phase: 'over', turn: null };
  }
  rounds[st.round] = r;
  const next = { ...st, rounds };
  return { ...next, turn: isFree(next) ? guessersOf(next)[0] ?? null : nextGuesser(next, ev.by) };
}

/** The picker's client answers a letter guess. null = not allowed. */
export function applyGuess(st: HmState, by: string, letter: string, word: string, salt: string): HmState | null {
  const cur = currentRound(st);
  if (!cur || !canGuess(st, by) || !/^[A-Z]$/.test(letter) || roundView(cur).used.has(letter)) return null;
  const pos = positions(word, letter);
  return afterEvent(st, { by, t: 'letter', g: letter, pos, ok: pos.length > 0 }, word, salt);
}

/** The picker's client answers an attempt to solve the whole thing. A wrong solve counts as a miss and ends the turn. */
export function applySolve(st: HmState, by: string, text: string, word: string, salt: string): HmState | null {
  const g = normalizeWord(text);
  if (!currentRound(st) || !canGuess(st, by) || checkWord(g)) return null;
  return afterEvent(st, { by, t: 'solve', g, pos: [], ok: g === word }, word, salt);
}

/** The turn clock ran out or the guesser went away. */
export function passTurn(st: HmState): HmState {
  if (st.phase !== 'play') return st;
  return { ...st, turn: isFree(st) ? guessersOf(st)[0] ?? null : nextGuesser(st, st.turn) };
}

/** The picker went away (or never picked): the round ends without them. */
export function abandonRound(st: HmState): HmState {
  const rounds = st.rounds.slice(0, st.round);
  if (st.phase === 'pick') {
    rounds.push({ picker: pickerOf(st), hint: '', commit: '', mask: '', log: [], end: 'skipped' });
  } else if (st.phase === 'play') {
    rounds.push({ ...st.rounds[st.round], end: 'left' });
  } else return st;
  return { ...st, rounds, phase: 'over', turn: null };
}

/** After a round: on to the next picker who's still in the game, or the end of the game. */
export function nextRound(st: HmState): HmState {
  const rounds = st.rounds.slice();
  let round = st.round + 1;
  while (round < st.players.length && st.dropped.includes(st.players[round])) {
    rounds[round] = { picker: st.players[round], hint: '', commit: '', mask: '', log: [], end: 'skipped' };
    round++;
  }
  if (round >= st.players.length || activePlayers(st).length < 2) return { ...st, rounds, round: Math.min(round, st.players.length), phase: 'done', turn: null };
  return { ...st, rounds, round, phase: 'pick', turn: null };
}

/** A player was gone for a minute: they're out of the game. */
export function dropPlayer(st: HmState, id: string): HmState {
  if (!st.players.includes(id) || st.dropped.includes(id) || st.phase === 'done') return st;
  let next: HmState = { ...st, dropped: [...st.dropped, id] };
  if (activePlayers(next).length < 2) {
    if (next.phase === 'play' || next.phase === 'pick') next = abandonRound(next);
    return { ...next, phase: 'done', turn: null };
  }
  if (pickerOf(st) === id && (st.phase === 'pick' || st.phase === 'play')) return abandonRound(next);
  if (next.phase === 'play') {
    if (next.turn === id || isFree(next)) next = { ...next, turn: isFree(next) ? guessersOf(next)[0] ?? null : nextGuesser(next, id) };
  }
  return next;
}

/**
 * Points: +1 per letter a guesser reveals, +5 for solving, +3 to the picker when the drawing
 * completes (only if their word checks out). If the picker's answers didn't match their word, the
 * round counts for the guessers: everyone who guessed gets the +5 solve bonus.
 */
export function scoreBoard(st: HmState, checks: (Verify | null | undefined)[]): Map<string, number> {
  const s = new Map(st.players.map((p) => [p, 0]));
  const add = (id: string, n: number) => s.has(id) && s.set(id, s.get(id)! + n);
  st.rounds.forEach((r, i) => {
    if (i > st.round) return;
    for (const e of r.log) {
      if (e.t === 'letter') add(e.by, e.pos.length);
      else if (e.ok) add(e.by, 5);
    }
    const c = checks[i];
    if (r.end === 'hanged' && c?.ok) add(r.picker, 3);
    if (c && !c.ok && !r.log.some((e) => e.t === 'solve' && e.ok)) for (const g of new Set(r.log.map((e) => e.by))) add(g, 5);
  });
  return s;
}

export function ranking(st: HmState, scores: Map<string, number>): { id: string; score: number }[] {
  return st.players.map((id) => ({ id, score: scores.get(id) ?? 0 })).sort((a, b) => b.score - a.score);
}

/** Loose shape check for a state received from someone else. */
export function isHmState(x: unknown): x is HmState {
  const s = x as HmState;
  return (
    !!s &&
    typeof s === 'object' &&
    typeof s.v === 'number' &&
    Array.isArray(s.players) &&
    s.players.every((p) => typeof p === 'string') &&
    Array.isArray(s.dropped) &&
    Array.isArray(s.rounds) &&
    s.rounds.every((r) => r && typeof r.mask === 'string' && Array.isArray(r.log)) &&
    typeof s.round === 'number' &&
    ['pick', 'play', 'over', 'done'].includes(s.phase)
  );
}
