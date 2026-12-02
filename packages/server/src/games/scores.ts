import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Db, tx } from '../db.ts';
import { type Ctx, requireUser } from '../session.ts';
import type { OnResults } from './lobbies.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
export const LEADERBOARD_PERIODS = { day: DAY_MS, week: 7 * DAY_MS, all: Infinity } as const;

/** Saves a finished public round (private chat-started rooms aren't recorded). */
export function saveResults(db: Db): OnResults {
  return ({ game, mode, room, round, ranking }) => {
    if (room !== 'public') return;
    const at = Date.now();
    const ins = db.prepare(
      'INSERT INTO game_scores (game, mode, round, user_id, place, players, score, value, at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)',
    );
    // One transaction: one disk sync for the whole ranking, not one per player.
    tx(db, () =>
      ranking.forEach((r, i) => {
        const value = typeof r.value === 'number' && Number.isFinite(r.value) ? r.value : null;
        const place = Number.isInteger(r.place) && r.place! >= 1 ? r.place! : i + 1;
        ins.run(game, mode, round, r.id, place, ranking.length, r.score.slice(0, 64), value, at, r.id);
      }),
    );
  };
}

export interface LeaderRow {
  userId: string;
  /** Best result's text, if any round had a number. */
  best: string | null;
  value: number | null;
  wins: number;
  rounds: number;
}

export function leaderboard(db: Db, game: string, mode: string, period: keyof typeof LEADERBOARD_PERIODS, now = Date.now()): LeaderRow[] {
  const since = period === 'all' ? 0 : now - LEADERBOARD_PERIODS[period];
  const rows = db
    .prepare(
      `SELECT user_id AS userId, COUNT(*) AS rounds, SUM(CASE WHEN place = 1 AND players > 1 AND NOT EXISTS (
         SELECT 1 FROM game_scores o WHERE o.game = s.game AND o.mode = s.mode AND o.round = s.round AND o.at = s.at AND o.place = 1 AND o.user_id <> s.user_id
       ) THEN 1 ELSE 0 END) AS wins, MAX(value) AS value
       FROM game_scores s WHERE game = ? AND mode = ? AND at >= ? GROUP BY user_id`,
    )
    .all(game, mode, since) as { userId: string; rounds: number; wins: number; value: number | null }[];
  const bestText = db.prepare('SELECT score FROM game_scores WHERE game = ? AND mode = ? AND user_id = ? AND at >= ? AND value = ? ORDER BY at LIMIT 1');
  // Rank and cut to the top 50 first, then look up only those rows' best-result text.
  return rows
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || b.wins - a.wins || b.rounds - a.rounds)
    .slice(0, 50)
    .map((r) => ({
      ...r,
      best: r.value === null ? null : ((bestText.get(game, mode, r.userId, since, r.value) as { score: string } | undefined)?.score ?? null),
    }));
}

export function leaderboardRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get('/api/games/:game/leaderboard', async (req) => {
    requireUser(ctx, req);
    const { game } = z.object({ game: z.string().regex(/^[a-z0-9-]{1,32}$/) }).parse(req.params);
    const q = z.object({ mode: z.string().max(32).optional(), period: z.enum(['day', 'week', 'all']).default('day') }).parse(req.query);
    return leaderboard(ctx.db, game, q.mode ?? 'default', q.period);
  });
}
