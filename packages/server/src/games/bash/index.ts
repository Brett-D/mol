// Bachelor Bash on the server: the public-game module (driven by the games lobby framework) plus
// two small routes: the Survival leaderboard and the admin's "Showroom performers" switch.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allModeIds, BashGame, MAX_PLAYERS, parseModeId, TICK_HZ } from '@mol/shared/bash';
import { type Db, getSetting, setSetting } from '../../db.ts';
import { type Ctx, requireAdmin, requireUser } from '../../session.ts';
import type { PgContext, PgInstance, PgModule, PgPlayer } from '../types.ts';

const PERFORMERS_KEY = 'bash_performers';
const BOARD_KEY = 'bash_leaderboard';

export interface BoardEntry {
  wave: number;
  names: string[];
  at: number;
}
/** Best Survival wave per map and head count: { suite: { "3": {...} } }. */
export type Leaderboard = Record<string, Record<string, BoardEntry>>;

let db: Db | null = null;

export function performersOn(d: Db | null = db): boolean {
  return !d || getSetting(d, PERFORMERS_KEY) !== '0';
}

export function readBoard(d: Db): Leaderboard {
  try {
    return JSON.parse(getSetting(d, BOARD_KEY) ?? '{}') as Leaderboard;
  } catch {
    return {};
  }
}

/** Records a Survival run if it's the best wave for its map and player count. */
export function recordSurvival(d: Db, r: { map: string; wave: number; players: number; names: string[] }, now = Date.now()): boolean {
  if (r.wave <= 0 || r.players <= 0) return false;
  const board = readBoard(d);
  const byMap = (board[r.map] ??= {});
  const key = String(Math.min(MAX_PLAYERS, r.players));
  if ((byMap[key]?.wave ?? 0) >= r.wave) return false;
  byMap[key] = { wave: r.wave, names: r.names.slice(0, MAX_PLAYERS).map((n) => n.slice(0, 24)), at: now };
  setSetting(d, BOARD_KEY, JSON.stringify(board));
  return true;
}

export function bashRoutes(app: FastifyInstance, ctx: Ctx): void {
  db = ctx.db;
  app.get('/api/bash/leaderboard', async (req) => {
    requireUser(ctx, req);
    return { board: readBoard(ctx.db) };
  });
  app.get('/api/bash/settings', async (req) => {
    requireUser(ctx, req);
    return { performers: performersOn(ctx.db) };
  });
  app.put('/api/bash/settings', async (req) => {
    requireAdmin(ctx, req);
    const b = z.object({ performers: z.boolean() }).parse(req.body);
    setSetting(ctx.db, PERFORMERS_KEY, b.performers ? '1' : '0');
    return { performers: b.performers };
  });
}

export const bashModule: PgModule = {
  id: 'bash',
  tickHz: TICK_HZ,
  snapEvery: 1,
  minPlayers: 1,
  maxPlayers: MAX_PLAYERS,
  countdownSec: 5,
  joinInProgress: true,
  maxRoundSec: 3 * 60 * 60,
  modes: allModeIds(),
  create(ctx: PgContext, players: PgPlayer[]): PgInstance {
    const cfg = { ...parseModeId(ctx.mode), performers: performersOn() };
    const game = new BashGame(
      cfg,
      ctx.seed,
      players.map((p) => ({ id: p.id, name: p.name, team: p.team })),
    );
    let recorded = false;
    return {
      join: (p) => game.join({ id: p.id, name: p.name, team: p.team }),
      leave: (id) => game.leave(id),
      input: (id, input) => game.input(id, input),
      tick: () => game.tick(),
      snapshot: (id) => game.snapshot(id),
      results: () => {
        const res = game.results();
        if (res && !recorded) {
          recorded = true;
          const s = game.survivalResult();
          if (s && db) recordSurvival(db, s);
        }
        return res;
      },
    };
  },
};
