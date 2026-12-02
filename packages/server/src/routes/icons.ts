import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Ctx, requireUser } from '../session.ts';
import { fail } from '../util.ts';

/** A built-in buddy icon ('b:<id>') or a library item ('lib:<id>'). */
export const IconKey = z.string().regex(/^(b|lib):[A-Za-z0-9_-]{1,64}$/);

/**
 * Pick counts for buddy icons and GIFs, so "Popular" in the icon and GIF pickers reflects real use.
 * Popularity is how many different people picked something (repeat picks only break ties).
 */
/** Most different icons remembered per person (their oldest picks make room for new ones). */
export const PICKS_PER_USER = 300;

/** The built-in icon ids, from the web build (null if it isn't there, e.g. in tests). */
function builtinIds(webDist: string): Set<string> | null {
  try {
    const idx = JSON.parse(fs.readFileSync(path.join(webDist, 'buddyicons', 'index.json'), 'utf8')) as { icons: { id: string }[] };
    return new Set(idx.icons.map((i) => i.id));
  } catch {
    return null;
  }
}

export function iconRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  let builtins: Set<string> | null | undefined;

  app.post('/api/icons/pick', async (req) => {
    const a = requireUser(ctx, req);
    const { key } = z.object({ key: IconKey }).parse(req.body);
    const [kind, id] = key.split(':') as ['b' | 'lib', string];
    if (kind === 'lib') {
      // Only pictures and icons this person can actually see.
      const ok = db
        .prepare("SELECT 1 FROM library WHERE id = ? AND kind IN ('icon', 'picture') AND (shared = 1 OR owner_id = ?)")
        .get(id, a.user.id);
      if (!ok) return fail(404, 'no_such_icon');
    } else {
      if (builtins === undefined) builtins = builtinIds(ctx.cfg.webDist);
      if (builtins && !builtins.has(id)) return fail(404, 'no_such_icon');
    }
    db.prepare(
      `INSERT INTO icon_picks (key, user_id, n, last_at) VALUES (?, ?, 1, ?)
       ON CONFLICT (key, user_id) DO UPDATE SET n = MIN(n + 1, 1000), last_at = excluded.last_at`,
    ).run(key, a.user.id, Date.now());
    db.prepare(
      `DELETE FROM icon_picks WHERE user_id = ? AND key NOT IN (SELECT key FROM icon_picks WHERE user_id = ? ORDER BY last_at DESC LIMIT ${PICKS_PER_USER})`,
    ).run(a.user.id, a.user.id);
    return { ok: true };
  });

  app.get('/api/icons/popular', async (req) => {
    const a = requireUser(ctx, req);
    // Library items only when this person can see them (private ones stay private, even their ids).
    const rows = db
      .prepare(
        `SELECT p.key, COUNT(*) AS people, SUM(p.n) AS picks FROM icon_picks p
         LEFT JOIN library l ON p.key = 'lib:' || l.id
         WHERE p.key LIKE 'b:%' OR (l.id IS NOT NULL AND (l.shared = 1 OR l.owner_id = ?))
         GROUP BY p.key ORDER BY people DESC, picks DESC LIMIT 1000`,
      )
      .all(a.user.id) as { key: string; people: number; picks: number }[];
    // One number per key: people first, picks as a fraction for ties.
    return Object.fromEntries(rows.map((r) => [r.key, r.people + Math.min(r.picks, 999) / 1000]));
  });
}
