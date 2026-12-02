import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  LoginBody,
  PasswordBody,
  PreloginBody,
  RecoverFinishBody,
  RecoverStartBody,
  RecoveryUpdateBody,
  ResetFinishBody,
  SignupBody,
  type SignupMode,
} from '@mol/shared/protocol';
import { isValidScreenName, normalizeScreenName } from '@mol/shared/names';
import { getSetting, tx } from '../db.ts';
import {
  clearSessionCookie,
  COOKIE,
  type Ctx,
  getUser,
  requireUser,
  sessionFromToken,
  startSession,
  toMe,
  type UserRow,
} from '../session.ts';
import { fail, hashSecret, newId, RateLimiter, sha256, verifySecret } from '../util.ts';
import { broadcastUser } from './social.ts';
import { queueAutoJoins, validLink } from './convs.ts';

const DEFAULT_KDF = { alg: 'argon2id13', ops: 3, mem: 64 * 1024 * 1024 };

function byName(ctx: Ctx, name: string): UserRow | undefined {
  return ctx.db.prepare('SELECT * FROM users WHERE sn_norm = ?').get(normalizeScreenName(name)) as unknown as
    | UserRow
    | undefined;
}

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function signupMode(ctx: Ctx): SignupMode {
  return (getSetting(ctx.db, 'signup_mode') as SignupMode | null) ?? 'invite';
}

function inviteValid(ctx: Ctx, code: string | undefined): boolean {
  if (!code) return false;
  const row = ctx.db
    .prepare('SELECT max_uses, uses, expires_at, revoked FROM invites WHERE code = ?')
    .get(code) as { max_uses: number; uses: number; expires_at: number; revoked: number } | undefined;
  return !!row && !row.revoked && row.uses < row.max_uses && row.expires_at > Date.now();
}

export function hasAdmin(ctx: Ctx): boolean {
  return !!ctx.db.prepare('SELECT 1 FROM users WHERE is_admin = 1 AND disabled = 0').get();
}

export function adminSetupCode(ctx: Ctx): string {
  return ctx.cfg.adminSetupCode ?? getSetting(ctx.db, 'admin_setup_code')!;
}

export function authRoutes(app: FastifyInstance, ctx: Ctx): void {
  const loginByName = new RateLimiter(10, 15 * 60 * 1000);
  const loginByIp = new RateLimiter(60, 15 * 60 * 1000);
  const signupByIp = new RateLimiter(30, 60 * 60 * 1000);
  const recoverByName = new RateLimiter(5, 60 * 60 * 1000);
  const { db } = ctx;

  app.get('/api/auth/signup-info', async (req) => {
    const q = req.query as { invite?: string; token?: string; room?: string };
    const mode = signupMode(ctx);
    const tokenOk = (mode === 'open' || mode === 'both') && !!q.token && q.token === getSetting(db, 'signup_token');
    const inviteOk = (mode === 'invite' || mode === 'both') && inviteValid(ctx, q.invite);
    const room = mode !== 'closed' ? validLink(ctx, q.room) : null;
    return { mode, allowed: tokenOk || inviteOk || !!room, adminSetup: !hasAdmin(ctx), roomName: room?.name ?? null };
  });

  app.post('/api/auth/signup', async (req, reply) => {
    const b = SignupBody.parse(req.body);
    if (!signupByIp.allow(req.ip)) fail(429, 'slow_down');
    if (!isValidScreenName(b.screenName)) fail(400, 'bad_screen_name');
    const norm = normalizeScreenName(b.screenName);
    let isAdmin = false;
    let invite: string | null = null;
    if (b.adminCode) {
      if (hasAdmin(ctx) || !safeEq(b.adminCode.trim(), adminSetupCode(ctx))) fail(403, 'bad_admin_code');
      isAdmin = true;
    } else {
      const mode = signupMode(ctx);
      const tokenOk =
        (mode === 'open' || mode === 'both') && !!b.signupToken && b.signupToken === getSetting(db, 'signup_token');
      const inviteOk = (mode === 'invite' || mode === 'both') && inviteValid(ctx, b.invite);
      // A friend's room link works as an invite too (unless sign-ups are closed).
      const roomOk = mode !== 'closed' && !!validLink(ctx, b.roomLink);
      if (!tokenOk && !inviteOk && !roomOk) fail(403, mode === 'closed' ? 'signup_closed' : 'invite_required');
      if (!tokenOk && !roomOk) invite = b.invite!;
    }
    const id = newId();
    tx(db, () => {
      // Also can't take a name someone already shows as their display name.
    if (db.prepare('SELECT 1 FROM users WHERE sn_norm = ? OR dn_norm = ?').get(norm, norm)) fail(409, 'name_taken');
      if (invite) {
        const r = db
          .prepare('UPDATE invites SET uses = uses + 1 WHERE code = ? AND uses < max_uses AND revoked = 0')
          .run(invite);
        if (r.changes !== 1) fail(403, 'invite_required');
      }
      db.prepare(
        `INSERT INTO users (id, screen_name, sn_norm, salt, kdf, auth_hash, box_pk, sign_pk, wrapped_keys,
          recovery_wrapped, recovery_hash, is_admin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        b.screenName,
        norm,
        b.salt,
        JSON.stringify(b.kdf),
        hashSecret(b.authKey),
        b.boxPk,
        b.signPk,
        b.wrappedKeys,
        b.recovery.wrapped,
        hashSecret(b.recovery.auth),
        isAdmin ? 1 : 0,
        Date.now(),
      );
    });
    startSession(ctx, reply, id, b.device, b.remember);
    const user = getUser(db, id)!;
    broadcastUser(ctx, user);
    queueAutoJoins(ctx, [id]);
    return { me: toMe(db, user) };
  });

  app.post('/api/auth/prelogin', async (req) => {
    const b = PreloginBody.parse(req.body);
    const u = byName(ctx, b.screenName);
    if (u) return { salt: u.salt, kdf: JSON.parse(u.kdf) };
    // Unknown names get a stable fake salt so the response doesn't reveal who has an account.
    const secret = getSetting(db, 'server_secret')!;
    const fake = crypto.createHmac('sha256', secret).update(normalizeScreenName(b.screenName)).digest().subarray(0, 16);
    return { salt: fake.toString('base64'), kdf: DEFAULT_KDF };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const b = LoginBody.parse(req.body);
    const norm = normalizeScreenName(b.screenName);
    if (!loginByIp.allow(req.ip) || !loginByName.allow(norm)) fail(429, 'slow_down');
    const u = byName(ctx, b.screenName);
    if (!u || !verifySecret(b.authKey, u.auth_hash)) return fail(401, 'bad_login');
    if (u.disabled) fail(403, 'disabled');
    if (u.kicked_until > Date.now()) fail(423, 'kicked', { until: u.kicked_until });
    loginByName.reset(norm);
    startSession(ctx, reply, u.id, b.device, b.remember);
    return { me: toMe(db, u), wrappedKeys: u.wrapped_keys };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const a = sessionFromToken(ctx, req.cookies[COOKIE]);
    if (a) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(a.sessionId);
      ctx.hub.disconnectSessions([a.sessionId]);
    }
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    const a = requireUser(ctx, req);
    return { me: toMe(db, a.user), wrappedKeys: a.user.wrapped_keys };
  });

  app.post('/api/auth/password', async (req) => {
    const a = requireUser(ctx, req);
    const b = PasswordBody.parse(req.body);
    if (!loginByName.allow(a.user.sn_norm)) fail(429, 'slow_down');
    if (!verifySecret(b.oldAuthKey, a.user.auth_hash)) fail(401, 'bad_login');
    db.prepare('UPDATE users SET salt = ?, kdf = ?, auth_hash = ?, wrapped_keys = ? WHERE id = ?').run(
      b.salt,
      JSON.stringify(b.kdf),
      hashSecret(b.authKey),
      b.wrappedKeys,
      a.user.id,
    );
    const others = (db.prepare('SELECT id FROM sessions WHERE user_id = ? AND id != ?').all(a.user.id, a.sessionId) as { id: string }[]).map((r) => r.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(a.user.id, a.sessionId);
    ctx.hub.disconnectSessions(others);
    return { ok: true };
  });

  app.post('/api/auth/recovery', async (req) => {
    const a = requireUser(ctx, req);
    const b = RecoveryUpdateBody.parse(req.body);
    if (!verifySecret(b.authKey, a.user.auth_hash)) fail(401, 'bad_login');
    db.prepare('UPDATE users SET recovery_wrapped = ?, recovery_hash = ? WHERE id = ?').run(
      b.recovery.wrapped,
      hashSecret(b.recovery.auth),
      a.user.id,
    );
    return { ok: true };
  });

  function checkRecovery(screenName: string, recoveryAuth: string): UserRow {
    const norm = normalizeScreenName(screenName);
    if (!recoverByName.allow(norm)) fail(429, 'slow_down');
    const u = byName(ctx, screenName);
    if (!u || !verifySecret(recoveryAuth, u.recovery_hash)) return fail(401, 'bad_recovery');
    if (u.disabled) fail(403, 'disabled');
    return u;
  }

  app.post('/api/auth/recover/start', async (req) => {
    const b = RecoverStartBody.parse(req.body);
    const u = checkRecovery(b.screenName, b.recoveryAuth);
    return { recoveryWrapped: u.recovery_wrapped };
  });

  app.post('/api/auth/recover/finish', async (req, reply) => {
    const b = RecoverFinishBody.parse(req.body);
    const u = checkRecovery(b.screenName, b.recoveryAuth);
    db.prepare(
      'UPDATE users SET salt = ?, kdf = ?, auth_hash = ?, wrapped_keys = ?, recovery_wrapped = ?, recovery_hash = ? WHERE id = ?',
    ).run(
      b.salt,
      JSON.stringify(b.kdf),
      hashSecret(b.authKey),
      b.wrappedKeys,
      b.recovery.wrapped,
      hashSecret(b.recovery.auth),
      u.id,
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    ctx.hub.disconnect(u.id);
    startSession(ctx, reply, u.id, 'Browser', false);
    return { me: toMe(db, getUser(db, u.id)!) };
  });

  function byResetToken(token: string): UserRow {
    const u = db.prepare('SELECT * FROM users WHERE reset_hash = ?').get(sha256(token)) as unknown as
      | UserRow
      | undefined;
    if (!u || !u.reset_expires || u.reset_expires < Date.now()) return fail(404, 'reset_expired');
    return u;
  }

  app.get('/api/auth/reset/:token', async (req) => {
    const u = byResetToken((req.params as { token: string }).token);
    return { screenName: u.screen_name };
  });

  app.post('/api/auth/reset/finish', async (req, reply) => {
    const b = ResetFinishBody.parse(req.body);
    const u = byResetToken(b.resetToken);
    db.prepare(
      `UPDATE users SET salt = ?, kdf = ?, auth_hash = ?, box_pk = ?, sign_pk = ?, key_version = key_version + 1,
        wrapped_keys = ?, recovery_wrapped = ?, recovery_hash = ?, vault = NULL, vault_version = vault_version + 1,
        reset_hash = NULL, reset_expires = NULL WHERE id = ?`,
    ).run(
      b.salt,
      JSON.stringify(b.kdf),
      hashSecret(b.authKey),
      b.boxPk,
      b.signPk,
      b.wrappedKeys,
      b.recovery.wrapped,
      hashSecret(b.recovery.auth),
      u.id,
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    ctx.hub.disconnect(u.id);
    startSession(ctx, reply, u.id, 'Browser', false);
    const fresh = getUser(db, u.id)!;
    broadcastUser(ctx, fresh);
    return { me: toMe(db, fresh) };
  });

  app.get('/api/sessions', async (req) => {
    const a = requireUser(ctx, req);
    const rows = db
      .prepare('SELECT id, device, created_at, last_seen FROM sessions WHERE user_id = ? ORDER BY last_seen DESC')
      .all(a.user.id) as { id: string; device: string; created_at: number; last_seen: number }[];
    return rows.map((r) => ({
      id: r.id,
      device: r.device,
      createdAt: r.created_at,
      lastSeen: r.last_seen,
      current: r.id === a.sessionId,
    }));
  });

  app.delete('/api/sessions/:id', async (req) => {
    const a = requireUser(ctx, req);
    const id = (req.params as { id: string }).id;
    db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(id, a.user.id);
    ctx.hub.disconnectSessions([id]);
    return { ok: true };
  });
}
