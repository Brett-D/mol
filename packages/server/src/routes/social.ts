import type { FastifyInstance } from 'fastify';
import { ProfileBody, PushSubBody, VaultBody, WarnBody, type PublicUser } from '@mol/shared/protocol';
import { MAX_ICON_BYTES } from '@mol/shared/names';
import { type Ctx, getUser, requireUser, type UserRow } from '../session.ts';
import { fail, RateLimiter } from '../util.ts';
import { isPushEndpoint } from '../push.ts';
import { currentWarning, KICK_MS, WARN_ANON, WARN_NAMED, WARN_WINDOW_MS } from '../warn.ts';

export function publicUser(ctx: Ctx, u: UserRow, viewerId: string | null): PublicUser {
  return {
    id: u.id,
    screenName: u.screen_name,
    displayName: u.display_name ?? u.screen_name,
    boxPk: u.box_pk,
    signPk: u.sign_pk,
    keyVersion: u.key_version,
    iconVersion: u.icon_version,
    createdAt: u.created_at,
    isAdmin: !!u.is_admin,
    presence: ctx.hub.presence(u.id, viewerId),
  };
}

/** Tells everyone online about a profile/icon/admin change, with presence filtered for each viewer. */
export function broadcastUser(ctx: Ctx, u: UserRow): void {
  ctx.hub.broadcastEach((viewer) => ({ t: 'user', user: publicUser(ctx, u, viewer) }));
}

function sniffImage(buf: Buffer): string | null {
  if (buf.subarray(0, 6).toString('latin1') === 'GIF89a' || buf.subarray(0, 6).toString('latin1') === 'GIF87a')
    return 'image/gif';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'image/webp';
  return null;
}

export function socialRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, hub } = ctx;

  app.get('/api/users', async (req) => {
    const a = requireUser(ctx, req);
    const rows = db.prepare('SELECT * FROM users WHERE disabled = 0 ORDER BY sn_norm').all() as unknown as UserRow[];
    return rows.map((u) => publicUser(ctx, u, a.user.id));
  });

  app.get('/api/users/:id/profile', async (req) => {
    const a = requireUser(ctx, req);
    const u = getUser(db, (req.params as { id: string }).id);
    if (!u || u.disabled) return fail(404, 'no_such_user');
    return {
      user: publicUser(ctx, u, a.user.id),
      profile: u.profile ? JSON.parse(u.profile) : null,
    };
  });

  app.put('/api/profile', async (req) => {
    const a = requireUser(ctx, req);
    const b = ProfileBody.parse(req.body);
    const json = JSON.stringify(b.profile);
    if (json.length > 8000) fail(413, 'too_big');
    db.prepare('UPDATE users SET profile = ? WHERE id = ?').run(json, a.user.id);
    return { ok: true };
  });

  app.put('/api/icon', { bodyLimit: MAX_ICON_BYTES + 1024 }, async (req) => {
    const a = requireUser(ctx, req);
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length === 0) return fail(400, 'no_image');
    if (buf.length > MAX_ICON_BYTES) fail(413, 'too_big');
    const type = sniffImage(buf);
    if (!type) fail(415, 'not_an_image');
    db.prepare('UPDATE users SET icon = ?, icon_type = ?, icon_version = icon_version + 1 WHERE id = ?').run(
      buf,
      type,
      a.user.id,
    );
    const u = getUser(db, a.user.id)!;
    broadcastUser(ctx, u);
    return { iconVersion: u.icon_version };
  });

  app.delete('/api/icon', async (req) => {
    const a = requireUser(ctx, req);
    db.prepare('UPDATE users SET icon = NULL, icon_type = NULL, icon_version = icon_version + 1 WHERE id = ?').run(
      a.user.id,
    );
    broadcastUser(ctx, getUser(db, a.user.id)!);
    return { ok: true };
  });

  app.get('/api/icons/:id', async (req, reply) => {
    requireUser(ctx, req);
    const row = db.prepare('SELECT icon, icon_type FROM users WHERE id = ?').get((req.params as { id: string }).id) as
      | { icon: Uint8Array | null; icon_type: string | null }
      | undefined;
    if (!row?.icon || !row.icon_type) return fail(404, 'no_icon');
    reply
      .header('Content-Type', row.icon_type)
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('Content-Security-Policy', "default-src 'none'");
    return Buffer.from(row.icon);
  });

  app.get('/api/vault', async (req) => {
    const a = requireUser(ctx, req);
    return { vault: a.user.vault, version: a.user.vault_version };
  });

  app.put('/api/vault', { bodyLimit: 600 * 1024 }, async (req) => {
    const a = requireUser(ctx, req);
    const b = VaultBody.parse(req.body);
    const r = db
      .prepare('UPDATE users SET vault = ?, vault_version = vault_version + 1 WHERE id = ? AND vault_version = ?')
      .run(b.vault, a.user.id, b.version);
    if (r.changes !== 1) fail(409, 'vault_conflict', { version: getUser(db, a.user.id)!.vault_version });
    return { version: b.version + 1 };
  });

  app.get('/api/blocks', async (req) => {
    const a = requireUser(ctx, req);
    return (db.prepare('SELECT blocked_id FROM blocks WHERE blocker_id = ?').all(a.user.id) as { blocked_id: string }[]).map(
      (r) => r.blocked_id,
    );
  });

  app.put('/api/blocks/:id', async (req) => {
    const a = requireUser(ctx, req);
    const id = (req.params as { id: string }).id;
    if (id === a.user.id || !getUser(db, id)) fail(400, 'bad_user');
    db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id) VALUES (?, ?)').run(a.user.id, id);
    hub.send(id, { t: 'presence', userId: a.user.id, presence: hub.presence(a.user.id, id) });
    hub.send(a.user.id, { t: 'presence', userId: id, presence: hub.presence(id, a.user.id) });
    return { ok: true };
  });

  app.delete('/api/blocks/:id', async (req) => {
    const a = requireUser(ctx, req);
    const id = (req.params as { id: string }).id;
    db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(a.user.id, id);
    hub.send(id, { t: 'presence', userId: a.user.id, presence: hub.presence(a.user.id, id) });
    hub.send(a.user.id, { t: 'presence', userId: id, presence: hub.presence(id, a.user.id) });
    return { ok: true };
  });

  app.post('/api/warn', async (req) => {
    const a = requireUser(ctx, req);
    const b = WarnBody.parse(req.body);
    const now = Date.now();
    if (b.userId === a.user.id) fail(400, 'cannot_warn_self');
    const target = getUser(db, b.userId);
    if (!target) return fail(404, 'no_such_user');
    // You can only warn someone who recently messaged you, and only once per message.
    const last = db
      .prepare(
        `SELECT MAX(m.created_at) AS at FROM messages m
         JOIN members me ON me.conv_id = m.conv_id AND me.user_id = ?
         WHERE m.sender_id = ? AND m.created_at > ?`,
      )
      .get(a.user.id, target.id, now - WARN_WINDOW_MS) as { at: number | null };
    if (!last.at) fail(403, 'warn_not_allowed');
    const already = db
      .prepare('SELECT 1 FROM warn_log WHERE warner_id = ? AND target_id = ? AND created_at >= ?')
      .get(a.user.id, target.id, last.at);
    if (already) fail(403, 'already_warned');
    let level = currentWarning(target.warning, target.warning_at, now) + (b.anonymous ? WARN_ANON : WARN_NAMED);
    let kickedUntil = target.kicked_until;
    if (level >= 100) {
      level = 100;
      kickedUntil = now + KICK_MS;
    }
    db.prepare('INSERT INTO warn_log (warner_id, target_id, created_at) VALUES (?, ?, ?)').run(a.user.id, target.id, now);
    db.prepare('UPDATE users SET warning = ?, warning_at = ?, kicked_until = ? WHERE id = ?').run(
      level,
      now,
      kickedUntil,
      target.id,
    );
    hub.send(target.id, { t: 'warned', level: Math.round(level), by: b.anonymous ? null : a.user.id });
    if (kickedUntil > now) {
      hub.send(target.id, { t: 'kicked', until: kickedUntil });
      hub.disconnect(target.id, 4002, 'warning level too high');
    }
    hub.broadcastPresence(target.id);
    return { level: Math.round(level) };
  });

  app.get('/api/push/key', async () => ({ publicKey: ctx.push.publicKey }));

  app.post('/api/push/subscribe', async (req) => {
    const a = requireUser(ctx, req);
    const b = PushSubBody.parse(req.body);
    if (!isPushEndpoint(b.endpoint)) return fail(400, 'bad_push_endpoint');
    db.prepare(
      `INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    ).run(b.endpoint, a.user.id, b.keys.p256dh, b.keys.auth, Date.now());
    return { ok: true };
  });

  const pushTests = new RateLimiter(5, 60_000);
  /** "Send test notification": returns how many of your devices it went to (0 = none subscribed). */
  app.post('/api/push/test', async (req) => {
    const a = requireUser(ctx, req);
    if (!pushTests.allow(a.user.id)) fail(429, 'slow_down');
    return { sent: await ctx.push.test(a.user.id) };
  });

  app.post('/api/push/unsubscribe', async (req) => {
    const a = requireUser(ctx, req);
    const { endpoint } = req.body as { endpoint?: string };
    if (endpoint) db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(endpoint, a.user.id);
    return { ok: true };
  });
}
