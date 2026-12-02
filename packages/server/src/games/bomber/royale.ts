import * as S from '@mol/shared/bomber';
import type { PgContext, PgInstance, PgModule, PgPlayer, PgRanking } from '../types.ts';

/**
 * Bomber Royale: Bomber Arena for up to 20 players, run by the server. The arena grows with the head
 * count, everyone spawns spread out with 3 s of protection, and from the one-minute mark the arena
 * closes in ring by ring until one player is left (or nobody: a draw).
 *
 * Input: { t: client tick (acked back for prediction), d: direction 0-4, b: bomb presses so far }
 * Snapshot: the shared sim's Snap (packages/shared/src/bomber/sim.ts); full ones (the first, then
 *   every 2 s) also carry `sd` (the round seed: with the player count it gives the arena) and `ids`
 *   (user id per player index). One object per tick, shared by everyone.
 * Events: { k: 'ko', v: victim id, by: knocker-out id | null, left: players still in }
 *         { k: 'left', v: id, left }
 */

export const TICK_HZ = S.TICK_HZ;
export const SNAP_EVERY = 2;
/** A full state (the whole grid) every 2 s, so spectators catch up. */
const FULL_EVERY = 2 * TICK_HZ;
/** A player whose input stops for this long stands still (their connection is struggling). */
const STALE_INPUT = 3 * TICK_HZ;

export type RoyaleSnap = S.Snap & { sd?: number; ids?: string[] };

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Checks a player's input strictly: `{ d, b, t? }`, small whole numbers and nothing else. */
export function parseInput(v: unknown): { d: number; b: number; t: number | null } | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== 'd' && k !== 'b' && k !== 't')) return null;
  if (!isInt(o.d, 0, 4) || !isInt(o.b, 0, 1e9)) return null;
  if (o.t !== undefined && !isInt(o.t, 0, 1e9)) return null;
  return { d: o.d, b: o.b, t: o.t ?? null };
}

const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
};
const kos = (n: number) => `${n} KO${n === 1 ? '' : 's'}`;

/**
 * Results as shown in the lobby: 'Winner · 4 KOs', '2nd · 1 KO', 'Draw · 0 KOs', '7th · left'. The
 * leaderboard value is how many players you outlasted, then KOs (higher is better).
 */
export function royaleResults(w: S.World, ids: string[]): PgRanking[] {
  const draw = w.winner === -2;
  return S.royaleRanking(w).map((r) => ({
    id: ids[r.i],
    score: `${r.place === 1 ? (draw ? 'Draw' : 'Winner') : ordinal(r.place)} · ${r.left ? 'left' : kos(r.kills)}`,
    value: (ids.length - r.place) * 100 + r.kills,
    place: r.place,
  }));
}

export class Royale implements PgInstance {
  readonly ids: string[];
  readonly w: S.World;
  private ctx: PgContext;
  private inputs: (S.Input | undefined)[];
  private lastIn: number[];
  private acks: number[];
  private pendAck: (number | null)[];
  private heard: boolean[];
  private wasAlive: boolean[];
  private changed = new Set<number>();
  private lastFull = -Infinity;
  private snap: RoyaleSnap | null = null;

  constructor(ctx: PgContext, players: PgPlayer[]) {
    this.ctx = ctx;
    this.ids = players.slice(0, S.ROYALE_MAX).map((p) => p.id);
    const n = this.ids.length;
    this.w = S.newRoyale(ctx.seed, n);
    this.inputs = Array.from({ length: n }, () => undefined);
    this.lastIn = Array(n).fill(0);
    this.acks = Array(n).fill(0);
    this.pendAck = Array(n).fill(null);
    this.heard = Array(n).fill(false);
    this.wasAlive = this.w.players.map((p) => p.alive);
  }

  join(): boolean {
    return false;
  }

  leave(userId: string): void {
    const i = this.ids.indexOf(userId);
    const p = this.w.players[i];
    if (!p || p.out) return;
    const wasIn = p.alive;
    S.setOut(this.w, i);
    this.inputs[i] = undefined;
    this.wasAlive[i] = false;
    if (wasIn) this.ctx.emit({ k: 'left', v: userId, left: S.alivePlayers(this.w) });
  }

  input(userId: string, raw: unknown): void {
    const i = this.ids.indexOf(userId);
    if (i < 0 || this.w.players[i].out) return;
    const inp = parseInput(raw);
    if (!inp) return;
    // A page's first input sets its bomb counter (that's not a press).
    if (!this.heard[i]) {
      this.heard[i] = true;
      this.w.players[i].bc = inp.b;
    }
    this.inputs[i] = { d: inp.d, b: inp.b };
    this.lastIn[i] = this.w.tick;
    if (inp.t !== null) this.pendAck[i] = inp.t;
  }

  tick(): void {
    const w = this.w;
    this.inputs.forEach((inp, i) => {
      if (inp && w.tick - this.lastIn[i] > STALE_INPUT) inp.d = 0;
      const a = this.pendAck[i];
      if (a !== null) {
        this.acks[i] = a;
        this.pendAck[i] = null;
      } else this.acks[i]++;
    });
    S.step(w, this.inputs);
    for (const i of w.chg) this.changed.add(i);
    w.chg = [];
    w.players.forEach((p, i) => {
      if (this.wasAlive[i] && !p.alive) {
        const by = p.by >= 0 ? this.ids[p.by] : null;
        this.ctx.emit({ k: 'ko', v: this.ids[i], by, left: S.alivePlayers(w) });
      }
      this.wasAlive[i] = p.alive;
    });
    this.snap = null;
  }

  /** The same object for everyone (the framework serializes it once). */
  snapshot(_forUserId?: string): RoyaleSnap {
    if (!this.snap) {
      const full = this.w.tick - this.lastFull >= FULL_EVERY;
      const s: RoyaleSnap = S.encodeSnap(this.w, full, this.changed, this.acks);
      if (full) {
        s.sd = this.w.seed;
        s.ids = this.ids;
        this.lastFull = this.w.tick;
        this.changed.clear();
      }
      this.snap = s;
    }
    return this.snap;
  }

  results(): PgRanking[] | null {
    return this.w.phase === S.PH_DONE ? royaleResults(this.w, this.ids) : null;
  }
}

export const bomberRoyale: PgModule = {
  id: 'bomber-royale',
  tickHz: TICK_HZ,
  snapEvery: SNAP_EVERY,
  minPlayers: 2,
  maxPlayers: S.ROYALE_MAX,
  countdownSec: 10,
  joinInProgress: false,
  maxRoundSec: 300,
  modes: ['royale'],
  create: (ctx, players) => new Royale(ctx, players),
};
