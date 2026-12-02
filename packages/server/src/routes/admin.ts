import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { AdminInviteBody, AdminPurgeBody, AdminRoomPatch, AdminSettingsBody, AdminUserPatch } from '@mol/shared/protocol';
import { getSetting, setSetting, tx } from '../db.ts';
import { type Ctx, getUser, requireAdmin } from '../session.ts';
import { libraryWithdrawn } from './library.ts';
import { fail, newToken, sha256 } from '../util.ts';
import { signupMode } from './auth.ts';
import { gifRating } from './gifs.ts';
import { deleteConversation } from './convs.ts';
import { broadcastUser } from './social.ts';

export function adminRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, hub, cfg } = ctx;

  app.get('/api/admin/users', async (req) => {
    requireAdmin(ctx, req);
    return db
      .prepare(
        `SELECT u.id, u.screen_name AS screenName, u.display_name AS displayName, u.is_admin AS isAdmin, u.disabled, u.created_at AS createdAt,
          (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id = u.id) AS lastSeen
         FROM users u ORDER BY u.sn_norm`,
      )
      .all()
      .map((r) => ({ ...r, isAdmin: !!r.isAdmin, disabled: !!r.disabled, online: hub.isOnline(r.id as string) }));
  });

  app.patch('/api/admin/users/:id', async (req) => {
    const a = requireAdmin(ctx, req);
    const id = (req.params as { id: string }).id;
    const b = AdminUserPatch.parse(req.body);
    const u = getUser(db, id);
    if (!u) return fail(404, 'no_such_user');
    if (id === a.user.id && (b.disabled || b.isAdmin === false)) fail(400, 'cannot_demote_self');
    if (b.disabled !== undefined) db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(b.disabled ? 1 : 0, id);
    if (b.isAdmin !== undefined) db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(b.isAdmin ? 1 : 0, id);
    if (b.disabled) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      hub.disconnect(id, 4003, 'account disabled');
    }
    broadcastUser(ctx, getUser(db, id)!);
    return { ok: true };
  });

  app.post('/api/admin/users/:id/reset', async (req) => {
    requireAdmin(ctx, req);
    const id = (req.params as { id: string }).id;
    if (!getUser(db, id)) return fail(404, 'no_such_user');
    const token = newToken(24);
    db.prepare('UPDATE users SET reset_hash = ?, reset_expires = ? WHERE id = ?').run(
      sha256(token),
      Date.now() + 7 * 24 * 60 * 60 * 1000,
      id,
    );
    return { link: `${cfg.publicUrl}/?reset=${token}` };
  });

  app.delete('/api/admin/users/:id', async (req) => {
    const a = requireAdmin(ctx, req);
    const id = (req.params as { id: string }).id;
    if (id === a.user.id) fail(400, 'cannot_delete_self');
    hub.disconnect(id, 4003, 'account deleted');
    const rooms = (db.prepare(
      `SELECT c.id FROM conversations c JOIN members m ON m.conv_id = c.id WHERE m.user_id = ? AND c.type = 'room'`,
    ).all(id) as { id: string }[]).map((r) => r.id);
    const lib = db.prepare('SELECT id, kind, owner_id AS ownerId, hash FROM library WHERE owner_id = ?').all(id) as unknown as Parameters<typeof libraryWithdrawn>[1][];
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    // The library rows go with the account (ON DELETE CASCADE); remove their stored files too.
    for (const item of lib) {
      await ctx.store.delete(`lib-${item.id}`).catch(() => undefined);
      libraryWithdrawn(ctx, item, true);
    }
    for (const r of rooms) {
      if (!db.prepare('SELECT 1 FROM members WHERE conv_id = ?').get(r)) await deleteConversation(ctx, r);
    }
    return { ok: true };
  });

  app.get('/api/admin/invites', async (req) => {
    requireAdmin(ctx, req);
    return db
      .prepare(
        `SELECT code, max_uses AS maxUses, uses, expires_at AS expiresAt, note, created_at AS createdAt, revoked
         FROM invites ORDER BY created_at DESC`,
      )
      .all()
      .map((r) => ({ ...r, revoked: !!r.revoked, link: `${cfg.publicUrl}/?invite=${r.code}` }));
  });

  app.post('/api/admin/invites', async (req) => {
    const a = requireAdmin(ctx, req);
    const b = AdminInviteBody.parse(req.body);
    const code = newToken(9);
    db.prepare(
      'INSERT INTO invites (code, created_by, max_uses, expires_at, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(code, a.user.id, b.maxUses, Date.now() + b.expiresDays * 24 * 60 * 60 * 1000, b.note, Date.now());
    return { code, link: `${cfg.publicUrl}/?invite=${code}` };
  });

  app.delete('/api/admin/invites/:code', async (req) => {
    requireAdmin(ctx, req);
    db.prepare('UPDATE invites SET revoked = 1 WHERE code = ?').run((req.params as { code: string }).code);
    return { ok: true };
  });

  app.get('/api/admin/settings', async (req) => {
    requireAdmin(ctx, req);
    return {
      signupMode: signupMode(ctx),
      signupLink: `${cfg.publicUrl}/?join=${getSetting(db, 'signup_token')}`,
      gifSearch: getSetting(db, 'gif_search') !== '0',
      gifSearchAvailable: !!cfg.giphyApiKey,
      gifRating: gifRating(ctx),
    };
  });

  app.put('/api/admin/settings', async (req) => {
    requireAdmin(ctx, req);
    const b = AdminSettingsBody.parse(req.body);
    if (b.signupMode) setSetting(db, 'signup_mode', b.signupMode);
    if (b.gifSearch !== undefined) setSetting(db, 'gif_search', b.gifSearch ? '1' : '0');
    if (b.gifRating) setSetting(db, 'gif_rating', b.gifRating);
    return { ok: true };
  });

  app.post('/api/admin/settings/regenerate-link', async (req) => {
    requireAdmin(ctx, req);
    setSetting(db, 'signup_token', newToken(12));
    return { signupLink: `${cfg.publicUrl}/?join=${getSetting(db, 'signup_token')}` };
  });

  app.get('/api/admin/rooms', async (req) => {
    requireAdmin(ctx, req);
    return db
      .prepare(
        `SELECT c.id, c.name, c.created_at AS createdAt, c.auto_join AS autoJoin,
          (SELECT COUNT(*) FROM members m WHERE m.conv_id = c.id) AS members
         FROM conversations c WHERE c.type = 'room' ORDER BY c.created_at`,
      )
      .all()
      .map((r) => ({ ...r, autoJoin: !!r.autoJoin }));
  });

  app.patch('/api/admin/rooms/:id', async (req) => {
    requireAdmin(ctx, req);
    const b = AdminRoomPatch.parse(req.body);
    const r = db
      .prepare(`UPDATE conversations SET auto_join = ? WHERE id = ? AND type = 'room'`)
      .run(b.autoJoin ? 1 : 0, (req.params as { id: string }).id);
    if (r.changes !== 1) fail(404, 'no_such_room');
    return { ok: true };
  });


  app.get('/api/admin/stats', async (req) => {
    requireAdmin(ctx, req);
    const one = (sql: string) => (db.prepare(sql).get() as { n: number | null }).n ?? 0;
    let dbBytes = 0;
    try {
      dbBytes = fs.statSync(path.join(cfg.dataDir, 'mol.db')).size;
    } catch {
      /* in-memory database */
    }
    return {
      users: one('SELECT COUNT(*) AS n FROM users'),
      online: hub.onlineUserIds().length,
      conversations: one('SELECT COUNT(*) AS n FROM conversations'),
      messages: one('SELECT COUNT(*) AS n FROM messages'),
      files: one('SELECT COUNT(*) AS n FROM files WHERE committed = 1'),
      fileBytes: one('SELECT SUM(size) AS n FROM files WHERE committed = 1'),
      dbBytes,
      storage: ctx.store.kind,
    };
  });

  app.post('/api/admin/purge', async (req) => {
    requireAdmin(ctx, req);
    const b = AdminPurgeBody.parse(req.body);
    const files = b.files
      ? (db.prepare('SELECT id FROM files WHERE created_at < ?').all(b.before) as { id: string }[])
      : [];
    const r = tx(db, () => {
      const m = db.prepare('DELETE FROM messages WHERE created_at < ?').run(b.before);
      if (b.files) db.prepare('DELETE FROM files WHERE created_at < ?').run(b.before);
      return m.changes;
    });
    for (const f of files) await ctx.store.delete(f.id).catch(() => undefined);
    return { messages: Number(r), files: files.length };
  });
}
