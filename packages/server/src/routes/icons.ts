import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Ctx, requireUser } from '../session.ts';

/** A built-in buddy icon ('b:<id>') or a library item ('lib:<id>'). */
export const IconKey = z.string().regex(/^(b|lib):[A-Za-z0-9_-]{1,64}$/);

/**
 * Pick counts for buddy icons and GIFs, so "Popular" in the icon and GIF pickers reflects real use.
 * Popularity is how many different people picked something (repeat picks only break ties).
 */
export function iconRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;

  app.post('/api/icons/pick', async (req) => {
    const a = requireUser(ctx, req);
    const { key } = z.object({ key: IconKey }).parse(req.body);
    db.prepare(
      `INSERT INTO icon_picks (key, user_id, n, last_at) VALUES (?, ?, 1, ?)
       ON CONFLICT (key, user_id) DO UPDATE SET n = MIN(n + 1, 1000), last_at = excluded.last_at`,
    ).run(key, a.user.id, Date.now());
    return { ok: true };
  });

  app.get('/api/icons/popular', async (req) => {
    requireUser(ctx, req);
    const rows = db
      .prepare('SELECT key, COUNT(*) AS people, SUM(n) AS picks FROM icon_picks GROUP BY key ORDER BY people DESC, picks DESC LIMIT 1000')
      .all() as { key: string; people: number; picks: number }[];
    // One number per key: people first, picks as a fraction for ties.
    return Object.fromEntries(rows.map((r) => [r.key, r.people + Math.min(r.picks, 999) / 1000]));
  });
}
