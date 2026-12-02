/**
 * MOL Ski Race: the multiplayer layer on top of the single-player engine. Pure (no DOM), so it's tested
 * in node. Everyone skis the same seeded course and simulates only their own skier; the others arrive as
 * ~10 Hz reports and are drawn as ghosts slightly in the past, interpolated between reports.
 */
import {
  BEAST_AGAIN_M,
  BEAST_GIVE_UP,
  PX_PER_M,
  beastReaches,
  chase,
  createGame,
  decodeSkier,
  encodeSkier,
  interpolate,
  newSkier,
  spawnBeast,
  type Beast,
  type GameState,
  type Skier,
  type SkierWire,
} from './engine.ts';

export type RaceMode = 'race' | 'slalom' | 'long';
export const asRaceMode = (m: unknown): RaceMode => (m === 'slalom' || m === 'long' ? m : 'race');

export const REPORT_MS = 100;
/** Ghosts are drawn this far in the past, so there's nearly always a report on each side to blend. */
export const GHOST_DELAY_MS = 130;
export const COUNTDOWN_MS = 3000;
/** Longest believable wait for a server countdown; anything further out is clock skew. */
export const MAX_LOBBY_WAIT_MS = 30_000;

/**
 * Local start time from the server's countdown end (server clock). Clocks differ a little, which only
 * shifts when my run starts (times are my own simulated time); a clearly broken clock counts down from now.
 */
export function goFromCountdown(endsAt: number | null | undefined, now: number): number {
  if (typeof endsAt !== 'number' || !Number.isFinite(endsAt) || endsAt - now > MAX_LOBBY_WAIT_MS) return now + COUNTDOWN_MS;
  return endsAt;
}
/** The host ends a chat match after this long, whoever is still skiing. */
export const MATCH_CAP_MS = 5 * 60_000;
/** A skier we haven't heard from for this long can't be the beast's target. */
export const STALE_MS = 4000;
/** Long Run: the beast wakes up when the leader gets this far. */
export const RACE_BEAST_M = 1000;
/** After catching someone, the beast takes a breather before chasing the next leader. */
export const BEAST_REST_MS = 2500;

export const newRaceGame = (seed: number, mode: RaceMode) => createGame(seed, mode, { npcs: false, beast: false });

const SKIER_LEN = encodeSkier(newSkier()).length;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** What goes on the wire: encodeSkier (numbers rounded to 0.01) plus the sender's game time. */
export function packSkier(s: GameState): SkierWire {
  return [...encodeSkier(s.player).map((v) => (typeof v === 'number' ? r2(v) : v)), Math.round(s.t)];
}

/** Reads a report from someone else, rejecting anything malformed. */
export function unpackSkier(w: unknown): { s: Skier; t: number } | null {
  if (!Array.isArray(w) || w.length < SKIER_LEN || w.length > 32) return null;
  const s = decodeSkier(w.slice(0, SKIER_LEN) as SkierWire);
  const def = newSkier() as unknown as Record<string, unknown>;
  const rec = s as unknown as Record<string, unknown>;
  for (const k of Object.keys(def)) {
    const v = rec[k];
    const ok = k === 'touch' ? v === null || (typeof v === 'string' && v.length <= 16) : typeof v === typeof def[k] && (typeof v !== 'number' || Number.isFinite(v));
    if (!ok) rec[k] = def[k];
  }
  const t = typeof w[SKIER_LEN] === 'number' && Number.isFinite(w[SKIER_LEN]) ? (w[SKIER_LEN] as number) : 0;
  return { s, t };
}

// ---------- the field: everyone's latest reports ----------

export interface Sample {
  /** Local receive time, ms. */
  at: number;
  s: Skier;
  t: number;
}

export interface Racer {
  id: string;
  samples: Sample[];
  /** Metres downhill. */
  m: number;
  /** Final score once done: ms (race / slalom) or metres (long). */
  done: number | null;
  doneAt: number;
  seenAt: number;
}

export type Field = Map<string, Racer>;

function racer(f: Field, id: string): Racer {
  let r = f.get(id);
  if (!r) f.set(id, (r = { id, samples: [], m: 0, done: null, doneAt: 0, seenAt: 0 }));
  return r;
}

export function addReport(f: Field, id: string, wire: unknown, m: unknown, at: number): void {
  const r = racer(f, id);
  r.seenAt = at;
  if (typeof m === 'number' && Number.isFinite(m) && m >= 0) r.m = Math.round(m);
  const g = unpackSkier(wire);
  if (!g) return;
  const last = r.samples[r.samples.length - 1];
  if (last && at < last.at) return;
  r.samples.push({ at, s: g.s, t: g.t });
  if (r.samples.length > 12) r.samples.splice(0, r.samples.length - 12);
}

export function markDone(f: Field, id: string, score: unknown, m: unknown, at: number): void {
  const r = racer(f, id);
  r.seenAt = at;
  if (typeof m === 'number' && Number.isFinite(m) && m >= 0) r.m = Math.round(m);
  if (r.done === null && typeof score === 'number' && Number.isFinite(score) && score >= 0) {
    r.done = score;
    r.doneAt = at;
  }
}

/** A ghost as of local time `at` (already delayed by the caller), blended between the reports around it. */
export function ghostAt(r: Racer, at: number): { s: Skier; t: number } | null {
  const sm = r.samples;
  if (!sm.length) return null;
  if (at <= sm[0].at) return { s: sm[0].s, t: sm[0].t };
  for (let i = sm.length - 1; i >= 0; i--) {
    const a = sm[i];
    if (a.at > at) continue;
    const b = sm[i + 1];
    if (!b) return { s: a.s, t: a.t };
    const k = (at - a.at) / Math.max(1, b.at - a.at);
    return { s: interpolate(a.s, b.s, k), t: a.t + (b.t - a.t) * k };
  }
  return null;
}

export const latest = (r: Racer): Skier | null => r.samples[r.samples.length - 1]?.s ?? null;

// ---------- standings ----------

export function fmtTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 100));
  return `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}.${t % 10}`;
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

export interface Standing {
  id: string;
  m: number;
  done: number | null;
  doneAt: number;
}

/** Live order: race / slalom finishers by time, then everyone else by distance; long run by distance. */
export function liveOrder(mode: RaceMode, list: Standing[]): Standing[] {
  const byTime = mode !== 'long';
  return [...list].sort((a, b) => {
    if (byTime) {
      if ((a.done === null) !== (b.done === null)) return a.done === null ? 1 : -1;
      if (a.done !== null && b.done !== null) return a.done - b.done || a.doneAt - b.doneAt || (a.id < b.id ? -1 : 1);
    }
    return b.m - a.m || (a.id < b.id ? -1 : 1);
  });
}

/** Leaderboard text for one skier. */
export function scoreText(mode: RaceMode, s: Standing): string {
  if (s.done === null) return `${s.m} m`;
  return mode === 'long' ? `${Math.round(s.done)} m` : fmtTime(s.done);
}

/** Final ranking for the results card (same rules and format as the MOL Ski Open server). */
export function finalRanking(mode: RaceMode, list: Standing[]): { id: string; score: string }[] {
  const byTime = mode !== 'long';
  const done = list.filter((s) => s.done !== null);
  const dnf = list.filter((s) => s.done === null);
  done.sort((a, b) => (byTime ? a.done! - b.done! : b.done! - a.done!) || a.doneAt - b.doneAt);
  dnf.sort((a, b) => b.m - a.m);
  return [...done.map((s) => ({ id: s.id, score: scoreText(mode, s) })), ...dnf.map((s) => ({ id: s.id, score: `DNF · ${Math.round(s.m)} m` }))];
}

/** Top `n` plus me (if I'm further down), with places. */
export function boardRows(order: Standing[], myId: string, n = 5): { place: number; s: Standing }[] {
  const rows = order.slice(0, n).map((s, i) => ({ place: i + 1, s }));
  const mine = order.findIndex((s) => s.id === myId);
  if (mine >= n) rows.push({ place: mine + 1, s: order[mine] });
  return rows;
}

/** Chat match host: the race is over once everyone is done or gone, or at the time cap. */
export function matchOver(players: string[], f: Field, here: Set<string>, sinceStart: number, goneMs: number): boolean {
  if (sinceStart >= MATCH_CAP_MS) return true;
  return players.every((id) => f.get(id)?.done != null || (!here.has(id) && sinceStart > goneMs));
}

// ---------- the beast chases the leader (Long Run) ----------

export interface Chaser {
  b: Beast | null;
  /** Wakes up when the leader passes this y. */
  nextY: number;
  /** ms of rest left after a catch. */
  rest: number;
  target: string | null;
}

export const newChaser = (): Chaser => ({ b: null, nextY: RACE_BEAST_M * PX_PER_M, rest: 0, target: null });

export interface Pos {
  id: string;
  x: number;
  y: number;
}

/** The skier furthest downhill (ties: lowest id, so every client agrees). */
export function leaderOf(cands: Pos[]): Pos | null {
  let best: Pos | null = null;
  for (const c of cands) if (!best || c.y > best.y || (c.y === best.y && c.id < best.id)) best = c;
  return best;
}

/**
 * Advances the beast one step towards the current leader. `isOut` says who's finished: when the beast's
 * target is out (caught, crashed or gone), it rests and then reappears behind whoever leads now.
 * Returns who it reached this step (only the leader's own client acts on that).
 */
export function stepChaser(c: Chaser, seed: number, leader: Pos | null, dtMs: number, isOut: (id: string) => boolean): { c: Chaser; reached: string | null; woke: boolean } {
  const n: Chaser = { ...c };
  if (n.target && isOut(n.target)) {
    n.b = null;
    n.target = null;
    n.rest = BEAST_REST_MS;
    n.nextY = 0;
  }
  if (n.rest > 0) {
    n.rest = Math.max(0, n.rest - dtMs);
    return { c: n, reached: null, woke: false };
  }
  if (!leader) return { c: n, reached: null, woke: false };
  let woke = false;
  if (!n.b) {
    if (leader.y < n.nextY) return { c: n, reached: null, woke: false };
    n.b = spawnBeast(seed, leader.x, leader.y);
    woke = true;
  }
  if (leader.y - n.b.y > BEAST_GIVE_UP) {
    n.b = null;
    n.target = null;
    n.nextY = leader.y + BEAST_AGAIN_M * PX_PER_M;
    return { c: n, reached: null, woke };
  }
  n.b = chase(n.b, leader.x, leader.y, dtMs);
  n.target = leader.id;
  return { c: n, reached: beastReaches(n.b, leader.x, leader.y) ? leader.id : null, woke };
}
