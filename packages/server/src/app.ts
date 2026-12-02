import fs from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { ZodError } from 'zod';
import type { Config } from './config.ts';
import { type Db, getSetting, openDb, setSetting } from './db.ts';
import { createBlobStore, type FileStore, LocalFileStore } from './files.ts';
import { Hub } from './hub.ts';
import { createPush } from './push.ts';
import { adminRoutes } from './routes/admin.ts';
import { adminSetupCode, authRoutes, hasAdmin } from './routes/auth.ts';
import { convRoutes } from './routes/convs.ts';
import { libraryRoutes } from './routes/library.ts';
import { wallpaperRoutes } from './routes/wallpaper.ts';
import { soundRoutes } from './routes/sounds.ts';
import { nameRoutes } from './routes/names.ts';
import { gifRoutes } from './routes/gifs.ts';
import { iconRoutes } from './routes/icons.ts';
import { LobbyManager } from './games/lobbies.ts';
import { registerPublicGames } from './games/registry.ts';
import { leaderboardRoutes, saveResults } from './games/scores.ts';
import { socialRoutes } from './routes/social.ts';
import { type Ctx, requireUser } from './session.ts';
import { HttpError, newToken } from './util.ts';
import { SendThrottle } from './warn.ts';
import { wsRoutes } from './ws.ts';
import { bashRoutes } from './games/bash/index.ts';
import path from 'node:path';

export interface BuiltApp {
  app: FastifyInstance;
  ctx: Ctx;
}

function initSettings(db: Db, cfg: Config): void {
  if (!getSetting(db, 'server_secret')) setSetting(db, 'server_secret', newToken());
  if (!getSetting(db, 'signup_token')) setSetting(db, 'signup_token', newToken(12));
  if (!getSetting(db, 'signup_mode')) setSetting(db, 'signup_mode', 'invite');
  if (!cfg.adminSetupCode && !getSetting(db, 'admin_setup_code')) setSetting(db, 'admin_setup_code', newToken(9));
}

export async function buildApp(cfg: Config, opts: { db?: Db; store?: FileStore } = {}): Promise<BuiltApp> {
  const app = Fastify({
    logger: { level: cfg.logLevel },
    // Trust only the configured number of proxy hops (Azure's front end), never arbitrary X-Forwarded-For.
    trustProxy: cfg.trustProxy > 0 ? (_addr: string, hop: number) => hop < cfg.trustProxy : false,
    bodyLimit: 1024 * 1024,
  });
  const opened = opts.db ? null : openDb(cfg.dataDir);
  const db = opts.db ?? opened!.db;
  initSettings(db, cfg);
  const store =
    opts.store ?? (cfg.storageAccountUrl ? await createBlobStore(cfg.storageAccountUrl) : new LocalFileStore(cfg.dataDir));
  const hub = new Hub(db, cfg.presenceGraceMs);
  const ctx: Ctx = {
    db,
    cfg,
    hub,
    store,
    push: createPush(db, cfg.publicUrl, app.log),
    throttle: new SendThrottle(),
    lobbies: new LobbyManager(hub, (id) => {
      const u = db.prepare('SELECT screen_name, display_name FROM users WHERE id = ?').get(id) as { screen_name: string; display_name: string | null } | undefined;
      return u ? u.display_name ?? u.screen_name : 'Someone';
    }, saveResults(db)),
    log: app.log,
  };

  if (opened && opened.migration.from !== opened.migration.to) {
    app.log.warn(`Database upgraded from schema v${opened.migration.from} to v${opened.migration.to} (backup: ${opened.migration.backup ?? 'none needed'})`);
    // Keep an off-box copy of the pre-upgrade database too.
    if (opened.migration.backup && store.kind === 'blob') {
      const file = opened.migration.backup;
      void store.uploadBackup(file, path.basename(file)).catch((e) => app.log.error({ err: String(e) }, 'pre-upgrade backup upload failed'));
    }
  }

  if (!hasAdmin(ctx)) {
    app.log.warn(`No MOL admin yet. Sign up with admin setup code: ${adminSetupCode(ctx)}`);
  }

  await app.register(cookie);
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  app.addContentTypeParser(
    ['application/octet-stream', 'image/gif', 'image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg'],
    { parseAs: 'buffer' },
    (_req, body, done) => done(null, body),
  );

  // Cross-site request forgery guard: browsers can't add custom headers to cross-site form posts.
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/') && req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-mol'] !== '1') {
      return reply.code(403).send({ error: 'csrf' });
    }
  });

  const csp = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob: data:",
    `connect-src 'self' ${store.origin ?? ''}`.trim(),
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');

  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    if (cfg.secureCookies) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', csp);
    if (req.url.startsWith('/api/') && !reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, ...err.extra });
    if (err instanceof ZodError) return reply.code(400).send({ error: 'bad_request', issues: err.issues.slice(0, 5) });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.code(500).send({ error: 'server_error' });
  });

  app.get('/api/health', async () => ({ ok: true }));

  authRoutes(app, ctx);
  socialRoutes(app, ctx);
  convRoutes(app, ctx);
  adminRoutes(app, ctx);
  libraryRoutes(app, ctx);
  wallpaperRoutes(app, ctx);
  soundRoutes(app, ctx);
  nameRoutes(app, ctx);
  gifRoutes(app, ctx);
  iconRoutes(app, ctx);
  registerPublicGames(ctx.lobbies);
  leaderboardRoutes(app, ctx);
  app.get('/api/games/public', async (req) => {
    requireUser(ctx, req);
    return ctx.lobbies.summary();
  });
  bashRoutes(app, ctx);
  wsRoutes(app, ctx);

  if (fs.existsSync(path.join(cfg.webDist, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: cfg.webDist,
      index: false,
      wildcard: true,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.header('Cache-Control', 'no-cache');
        }
      },
    });
    const indexHtml = fs.readFileSync(path.join(cfg.webDist, 'index.html'));
    const sendIndex = (_req: unknown, reply: import('fastify').FastifyReply) =>
      reply.header('Cache-Control', 'no-cache').type('text/html').send(indexHtml);
    app.get('/', sendIndex);
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !path.extname(req.url.split('?')[0])) {
        return sendIndex(req, reply);
      }
      return reply.code(404).send({ error: 'not_found' });
    });
  }

  app.addHook('onClose', async () => {
    ctx.lobbies.stopAll();
    hub.closeAll();
  });

  return { app, ctx };
}
