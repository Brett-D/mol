import type { PgInstance, PgModule, PgPlayer, PgRanking } from '../types.ts';

/**
 * MOL Ski Open: an always-on public ski race. Every client simulates its own skier on the same seeded
 * course (packages/web/src/ui/games/ski/engine.ts) and reports where it is; the server collects those
 * reports and sends everyone the field at 10 Hz, so they see each other as ghosts. Friends-only
 * server, so reports are sanity-checked rather than re-simulated.
 *
 * Input: { s: SkierWire (encodeSkier), m: metres downhill, done?: { ms?: race time, m?: final metres } }
 * Snapshot: { seed, mode, p: { [userId]: [SkierWire | null, metres, doneScore | null] } }
 */
export const SKI_OPEN_MODES = ['race', 'slalom', 'long'] as const;

const TICK_HZ = 10;
const ROUND_SEC = 300;
const MAX_WIRE = 32;

function cleanWire(w: unknown): (number | boolean | string | null)[] | null {
  if (!Array.isArray(w) || w.length > MAX_WIRE) return null;
  const out: (number | boolean | string | null)[] = [];
  for (const v of w) {
    if (v === null || typeof v === 'boolean') out.push(v);
    else if (typeof v === 'number' && Number.isFinite(v)) out.push(Math.round(v * 100) / 100);
    else if (typeof v === 'string' && v.length <= 16) out.push(v);
    else return null;
  }
  return out;
}

const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);

export function fmtRaceTime(ms: number): string {
  const t = Math.max(0, Math.round(ms / 100));
  return `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}.${t % 10}`;
}

export interface Racer {
  wire: (number | boolean | string | null)[] | null;
  m: number;
  done: number | null;
  doneAt: number;
}

/** Finishers first (fastest time, or furthest in Long Run), then everyone else by distance. */
export function rankSki(mode: string, racers: Map<string, Racer>): PgRanking[] {
  const all = [...racers];
  const byTime = mode !== 'long';
  const finished = all.filter(([, r]) => r.done !== null);
  const dnf = all.filter(([, r]) => r.done === null);
  finished.sort((a, b) => (byTime ? a[1].done! - b[1].done! : b[1].done! - a[1].done!) || a[1].doneAt - b[1].doneAt);
  dnf.sort((a, b) => b[1].m - a[1].m);
  return [
    ...finished.map(([id, r]) => ({ id, score: byTime ? fmtRaceTime(r.done!) : `${Math.round(r.done!)} m`, value: byTime ? -r.done! : r.done! })),
    ...dnf.map(([id, r]) => ({ id, score: `DNF · ${Math.round(r.m)} m` })),
  ];
}

export const skiOpen: PgModule = {
  id: 'ski-open',
  tickHz: TICK_HZ,
  snapEvery: 1,
  minPlayers: 1,
  maxPlayers: 20,
  countdownSec: 10,
  joinInProgress: false,
  // The module ends the round itself just before this (so stragglers get a DNF, not no results).
  maxRoundSec: ROUND_SEC + 5,
  modes: [...SKI_OPEN_MODES],
  create(ctx, players: PgPlayer[]): PgInstance {
    const racers = new Map<string, Racer>(players.map((p) => [p.id, { wire: null, m: 0, done: null, doneAt: 0 }]));
    let ticks = 0;
    let snap: { seed: number; mode: string; p: Record<string, unknown> } | null = null;
    return {
      join: () => false,
      // A finished run counts even if they close the window; only unfinished racers drop out.
      leave: (id) => {
        if (racers.get(id)?.done === null) racers.delete(id);
      },
      input(id, input) {
        const r = racers.get(id);
        if (!r || r.done !== null || !input || typeof input !== 'object') return;
        const i = input as { s?: unknown; m?: unknown; done?: { ms?: unknown; m?: unknown } };
        const wire = cleanWire(i.s);
        if (wire) r.wire = wire;
        const m = num(i.m, 1e6);
        if (m !== null) r.m = m;
        if (i.done && typeof i.done === 'object') {
          const score = ctx.mode === 'long' ? num(i.done.m, 1e6) : num(i.done.ms, 3_600_000);
          if (score !== null) {
            r.done = score;
            r.doneAt = ticks;
          }
        }
      },
      tick() {
        ticks++;
        snap = null;
      },
      snapshot() {
        if (!snap) {
          const p: Record<string, unknown> = {};
          for (const [id, r] of racers) p[id] = [r.wire, Math.round(r.m), r.done];
          snap = { seed: ctx.seed, mode: ctx.mode, p };
        }
        return snap;
      },
      results() {
        if (racers.size === 0) return [];
        const timeUp = ticks >= ROUND_SEC * TICK_HZ;
        if (!timeUp) for (const r of racers.values()) if (r.done === null) return null;
        return rankSki(ctx.mode, racers);
      },
    };
  },
};
