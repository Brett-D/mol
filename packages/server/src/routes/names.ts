import type { FastifyInstance } from 'fastify';
import { cleanDisplayName, isValidDisplayName, isValidScreenName, normalizeDisplayName, normalizeScreenName } from '@mol/shared/names';
import { NamesBody } from '@mol/shared/protocol';
import { type Ctx, getUser, requireAdmin, requireUser, toMe } from '../session.ts';
import { fail } from '../util.ts';
import { broadcastUser } from './social.ts';

/** How often someone (not an admin) can change their names. */
export const NAME_COOLDOWN_MS = 60 * 60 * 1000;

/**
 * Display names: what everyone sees, separate from the screen name you sign on with (which stays the
 * stable login and is always shown in Get Info). Unique, can't copy someone's screen name, rate
 * limited, and every change is kept for admins. E2E keys and key pinning use the user id, not names.
 */
export function nameRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;

  const record = (userId: string, kind: 'display' | 'format' | 'reset', oldName: string | null, newName: string | null, by: string) =>
    db
      .prepare('INSERT INTO name_changes (user_id, kind, old_name, new_name, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, kind, oldName, newName, by, Date.now());

  app.put('/api/me/names', async (req) => {
    const a = requireUser(ctx, req);
    const b = NamesBody.parse(req.body);
    const u = a.user;
    if (!u.is_admin) {
      const last = db.prepare("SELECT MAX(created_at) AS at FROM name_changes WHERE user_id = ? AND changed_by = ? AND kind != 'reset'").get(u.id, u.id) as {
        at: number | null;
      };
      const until = (last.at ?? 0) + NAME_COOLDOWN_MS;
      if (until > Date.now()) fail(429, 'name_cooldown', { retryAt: until });
    }

    let display: { name: string | null; norm: string | null } | undefined;
    if (b.displayName !== undefined) {
      if (b.displayName === null || normalizeDisplayName(b.displayName) === u.sn_norm) {
        // Back to (a format of) the screen name.
        display = { name: b.displayName === null ? null : cleanDisplayName(b.displayName), norm: null };
      } else {
        const name = cleanDisplayName(b.displayName);
        if (!isValidDisplayName(name)) fail(400, 'bad_display_name');
        const norm = normalizeDisplayName(name);
        const clash = db
          .prepare('SELECT 1 FROM users WHERE id != ? AND (sn_norm = ? OR dn_norm = ?)')
          .get(u.id, normalizeScreenName(name), norm);
        if (clash) fail(409, 'name_taken');
        display = { name, norm };
      }
    }
    let screen: string | undefined;
    if (b.screenName !== undefined) {
      const s = b.screenName.trim();
      if (!isValidScreenName(s) || normalizeScreenName(s) !== u.sn_norm) fail(400, 'format_only');
      screen = s;
    }

    if (display && (display.name ?? null) !== (u.display_name ?? null)) {
      db.prepare('UPDATE users SET display_name = ?, dn_norm = ? WHERE id = ?').run(display.name, display.norm, u.id);
      record(u.id, 'display', u.display_name ?? u.screen_name, display.name ?? screen ?? u.screen_name, u.id);
    }
    if (screen && screen !== u.screen_name) {
      db.prepare('UPDATE users SET screen_name = ? WHERE id = ?').run(screen, u.id);
      record(u.id, 'format', u.screen_name, screen, u.id);
    }
    const fresh = getUser(db, u.id)!;
    broadcastUser(ctx, fresh);
    return { me: toMe(db, fresh) };
  });

  app.get('/api/admin/name-changes', async (req) => {
    requireAdmin(ctx, req);
    return db
      .prepare(
        `SELECT n.id, n.user_id AS userId, u.screen_name AS screenName, n.kind, n.old_name AS oldName, n.new_name AS newName,
                n.changed_by AS changedBy, n.created_at AS createdAt
         FROM name_changes n JOIN users u ON u.id = n.user_id ORDER BY n.id DESC LIMIT 200`,
      )
      .all();
  });

  /** Admins can put someone's display name back to their screen name (e.g. after impersonation). */
  app.post('/api/admin/users/:id/reset-name', async (req) => {
    const a = requireAdmin(ctx, req);
    const u = getUser(db, (req.params as { id: string }).id);
    if (!u) return fail(404, 'not_found');
    if (u.display_name !== null) {
      db.prepare('UPDATE users SET display_name = NULL, dn_norm = NULL WHERE id = ?').run(u.id);
      record(u.id, 'reset', u.display_name, null, a.user.id);
      broadcastUser(ctx, getUser(db, u.id)!);
    }
    return { ok: true };
  });
}
