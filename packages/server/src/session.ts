import type { FastifyReply, FastifyRequest, FastifyBaseLogger } from 'fastify';
import type { Me } from '@mol/shared/protocol';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import type { FileStore } from './files.ts';
import type { Hub } from './hub.ts';
import type { PushService } from './push.ts';
import { fail, newId, newToken, sha256 } from './util.ts';
import { SendThrottle, warningOf } from './warn.ts';

import type { LobbyManager } from './games/lobbies.ts';

export interface Ctx {
  db: Db;
  cfg: Config;
  hub: Hub;
  store: FileStore;
  push: PushService;
  throttle: SendThrottle;
  /** Public (server-run) games, see docs/games-api.md. */
  lobbies: LobbyManager;
  log: FastifyBaseLogger;
}

export const COOKIE = 'mol_sid';
const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

export interface UserRow {
  id: string;
  screen_name: string;
  sn_norm: string;
  display_name: string | null;
  dn_norm: string | null;
  salt: string;
  kdf: string;
  auth_hash: string;
  box_pk: string;
  sign_pk: string;
  key_version: number;
  wrapped_keys: string;
  recovery_wrapped: string;
  recovery_hash: string;
  is_admin: number;
  disabled: number;
  created_at: number;
  profile: string | null;
  icon_version: number;
  warning: number;
  warning_at: number;
  kicked_until: number;
  vault: string | null;
  vault_version: number;
  reset_hash: string | null;
  reset_expires: number | null;
}

export interface Authed {
  user: UserRow;
  sessionId: string;
}

export function getUser(db: Db, id: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined;
}

export function toMe(db: Db, u: UserRow): Me {
  return {
    id: u.id,
    screenName: u.screen_name,
    displayName: u.display_name ?? u.screen_name,
    isAdmin: !!u.is_admin,
    warning: warningOf(db, u.id),
    keyVersion: u.key_version,
  };
}

export function sessionFromToken(ctx: Ctx, token: string | undefined): Authed | null {
  if (!token) return null;
  const now = Date.now();
  const row = ctx.db
    .prepare('SELECT id, user_id, last_seen FROM sessions WHERE token_hash = ?')
    .get(sha256(token)) as { id: string; user_id: string; last_seen: number } | undefined;
  if (!row) return null;
  if (now - row.last_seen > SESSION_MAX_AGE_S * 1000) {
    ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }
  const user = getUser(ctx.db, row.user_id);
  if (!user || user.disabled) return null;
  if (now - row.last_seen > 60_000) ctx.db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(now, row.id);
  return { user, sessionId: row.id };
}

export function requireUser(ctx: Ctx, req: FastifyRequest): Authed {
  const a = sessionFromToken(ctx, req.cookies[COOKIE]);
  if (!a) return fail(401, 'not_signed_in');
  if (a.user.kicked_until > Date.now()) fail(423, 'kicked', { until: a.user.kicked_until });
  return a;
}

export function requireAdmin(ctx: Ctx, req: FastifyRequest): Authed {
  const a = requireUser(ctx, req);
  if (!a.user.is_admin) fail(403, 'admin_only');
  return a;
}

export function startSession(ctx: Ctx, reply: FastifyReply, userId: string, device: string, remember: boolean): void {
  const token = newToken();
  const now = Date.now();
  ctx.db
    .prepare(
      'INSERT INTO sessions (id, user_id, token_hash, device, created_at, last_seen, remember) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(newId(), userId, sha256(token), device.slice(0, 80), now, now, remember ? 1 : 0);
  reply.setCookie(COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: ctx.cfg.secureCookies,
    ...(remember ? { maxAge: SESSION_MAX_AGE_S } : {}),
  });
}

export function clearSessionCookie(ctx: Ctx, reply: FastifyReply): void {
  reply.clearCookie(COOKIE, { path: '/', httpOnly: true, sameSite: 'strict', secure: ctx.cfg.secureCookies });
}
