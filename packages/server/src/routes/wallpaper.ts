import type { FastifyInstance } from 'fastify';
import {
  AdminWallpaperBody,
  WALLPAPER_BUILTINS,
  WallpaperBody,
  type WallpaperEntry,
  type WallpaperState,
} from '@mol/shared/protocol';
import { getSetting, setSetting, tx } from '../db.ts';
import { type Ctx, requireAdmin, requireUser, type Authed } from '../session.ts';
import { fail } from '../util.ts';

/**
 * One desktop wallpaper shared by everyone in Windows XP mode. Anyone can change it, with a
 * per-person cooldown, an admin lock, a history to restore from, and thumbs-down votes that
 * revert a change. Wallpaper images are shared library pictures (server-visible by design).
 */
const KEEP_HISTORY = 50;
const UNDO_WINDOW_MS = 2 * 60 * 1000;

interface Row {
  id: number;
  source: string;
  position: WallpaperEntry['position'];
  color: string;
  changedBy: string | null;
  action: WallpaperEntry['action'];
  createdAt: number;
}

const COLS = 'id, source, position, color, changed_by AS changedBy, action, created_at AS createdAt';

const services = new WeakMap<Ctx, ReturnType<typeof makeService>>();
export const wallpaperService = (ctx: Ctx) => {
  let s = services.get(ctx);
  if (!s) services.set(ctx, (s = makeService(ctx)));
  return s;
};

function makeService(ctx: Ctx) {
  const { db, hub } = ctx;

  const locked = () => getSetting(db, 'wallpaper_locked') === '1';
  const cooldownMin = () => Number(getSetting(db, 'wallpaper_cooldown_min') ?? 5);
  const thresholdSetting = () => Number(getSetting(db, 'wallpaper_vote_threshold') ?? 3);
  /** N thumbs-downs, or a majority of people online, whichever is smaller (at least 1). */
  const threshold = () => Math.max(1, Math.min(thresholdSetting(), Math.floor(hub.onlineUserIds().length / 2) + 1));

  const current = () => db.prepare(`SELECT ${COLS} FROM wallpaper_history ORDER BY id DESC LIMIT 1`).get() as Row | undefined;
  const votesFor = (id: number) => (db.prepare('SELECT COUNT(*) AS n FROM wallpaper_votes WHERE history_id = ?').get(id) as { n: number }).n;

  function state(): WallpaperState {
    const c = current() ?? null;
    return { current: c, votes: c ? votesFor(c.id) : 0, threshold: threshold(), voteSetting: thresholdSetting(), locked: locked(), cooldownMin: cooldownMin() };
  }

  function broadcast(by: string | null, action: WallpaperEntry['action'] | 'voted' | 'settings') {
    const s = state();
    hub.broadcast({ t: 'wallpaper', state: s, by, action });
  }

  function checkSource(source: string) {
    if (source.startsWith('builtin:') && !(WALLPAPER_BUILTINS as readonly string[]).includes(source.slice(8))) fail(400, 'bad_wallpaper');
    if (source.startsWith('lib:')) {
      const item = db.prepare("SELECT shared, kind FROM library WHERE id = ?").get(source.slice(4)) as { shared: number; kind: string } | undefined;
      // Everyone sees the desktop, so only shared pictures can be used.
      if (!item || !item.shared || item.kind !== 'picture') fail(400, 'bad_wallpaper');
    }
  }

  function guard(a: Authed, opts: { skipCooldown?: boolean } = {}) {
    if (a.user.is_admin) return;
    if (locked()) fail(423, 'wallpaper_locked');
    if (opts.skipCooldown) return;
    const last = db
      .prepare("SELECT MAX(created_at) AS at FROM wallpaper_history WHERE changed_by = ? AND action IN ('changed', 'restored')")
      .get(a.user.id) as { at: number | null };
    const until = (last.at ?? 0) + cooldownMin() * 60_000;
    if (until > Date.now()) fail(429, 'wallpaper_cooldown', { retryAt: until });
  }

  function insert(e: Omit<Row, 'id' | 'createdAt'>) {
    tx(db, () => {
      db.prepare('INSERT INTO wallpaper_history (source, position, color, changed_by, action, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        e.source,
        e.position,
        e.color,
        e.changedBy,
        e.action,
        Date.now(),
      );
      db.prepare(`DELETE FROM wallpaper_history WHERE id NOT IN (SELECT id FROM wallpaper_history ORDER BY id DESC LIMIT ${KEEP_HISTORY})`).run();
    });
  }

  /** The wallpaper that was showing before the current one (what Undo and vote-revert go back to). */
  function previous(): Row | null {
    const rows = db.prepare(`SELECT ${COLS} FROM wallpaper_history ORDER BY id DESC LIMIT 2`).all() as unknown as Row[];
    return rows[1] ?? null;
  }

  const DEFAULT = { source: 'builtin:hills', position: 'fill' as const, color: '#3a6ea5' };

  const usable = (source: string) => {
    if (!source.startsWith('lib:')) return true;
    const item = db.prepare('SELECT shared FROM library WHERE id = ?').get(source.slice(4)) as { shared: number } | undefined;
    return !!item?.shared;
  };

  /** A library picture stopped being shared (or was deleted): if it's on the desktop, go back to the last usable one. */
  function libraryWithdrawn(libId: string) {
    const cur = current();
    if (!cur || cur.source !== `lib:${libId}`) return;
    const rows = db.prepare(`SELECT ${COLS} FROM wallpaper_history ORDER BY id DESC LIMIT ${KEEP_HISTORY}`).all() as unknown as Row[];
    const prev = rows.slice(1).find((r) => usable(r.source)) ?? { ...DEFAULT };
    insert({ source: prev.source, position: prev.position, color: prev.color, changedBy: null, action: 'reverted' });
    broadcast(null, 'reverted');
  }

  return { locked, cooldownMin, thresholdSetting, threshold, current, votesFor, state, broadcast, checkSource, guard, insert, previous, usable, libraryWithdrawn, DEFAULT };
}

export function wallpaperRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const { locked, threshold, current, votesFor, state, broadcast, checkSource, guard, insert, previous, usable, DEFAULT } = wallpaperService(ctx);

  app.get('/api/wallpaper', async (req) => {
    const a = requireUser(ctx, req);
    const s = state();
    const last = db
      .prepare("SELECT MAX(created_at) AS at FROM wallpaper_history WHERE changed_by = ? AND action IN ('changed', 'restored')")
      .get(a.user.id) as { at: number | null };
    const myVote = s.current ? !!db.prepare('SELECT 1 FROM wallpaper_votes WHERE history_id = ? AND user_id = ?').get(s.current.id, a.user.id) : false;
    return {
      ...s,
      myVote,
      nextChangeAt: a.user.is_admin ? 0 : (last.at ?? 0) + s.cooldownMin * 60_000,
      history: db.prepare(`SELECT ${COLS} FROM wallpaper_history ORDER BY id DESC LIMIT ${KEEP_HISTORY}`).all(),
    };
  });

  app.put('/api/wallpaper', async (req) => {
    const a = requireUser(ctx, req);
    const b = WallpaperBody.parse(req.body);
    guard(a);
    checkSource(b.source);
    insert({ ...b, changedBy: a.user.id, action: a.user.is_admin && locked() ? 'admin' : 'changed' });
    broadcast(a.user.id, 'changed');
    return state();
  });

  app.post('/api/wallpaper/restore/:id', async (req) => {
    const a = requireUser(ctx, req);
    guard(a);
    const row = db.prepare(`SELECT ${COLS} FROM wallpaper_history WHERE id = ?`).get(Number((req.params as { id: string }).id)) as Row | undefined;
    if (!row) return fail(404, 'not_found');
    if (row.source.startsWith('lib:')) checkSource(row.source);
    insert({ source: row.source, position: row.position, color: row.color, changedBy: a.user.id, action: 'restored' });
    broadcast(a.user.id, 'restored');
    return state();
  });

  /** The person who just changed it can take it back for a couple of minutes, without a cooldown. */
  app.post('/api/wallpaper/undo', async (req) => {
    const a = requireUser(ctx, req);
    const cur = current();
    if (!cur || cur.changedBy !== a.user.id || !['changed', 'restored'].includes(cur.action) || Date.now() - cur.createdAt > UNDO_WINDOW_MS)
      return fail(403, 'cannot_undo');
    guard(a, { skipCooldown: true });
    const p = previous();
    const prev = p && usable(p.source) ? p : { ...DEFAULT };
    insert({ source: prev.source, position: prev.position, color: prev.color, changedBy: a.user.id, action: 'undone' });
    broadcast(a.user.id, 'undone');
    return state();
  });

  app.post('/api/wallpaper/vote', async (req) => {
    const a = requireUser(ctx, req);
    const cur = current();
    if (!cur) return fail(404, 'nothing_to_vote_on');
    if (locked()) return fail(423, 'wallpaper_locked');
    if (cur.changedBy === a.user.id) return fail(400, 'own_wallpaper');
    db.prepare('INSERT OR IGNORE INTO wallpaper_votes (history_id, user_id) VALUES (?, ?)').run(cur.id, a.user.id);
    if (votesFor(cur.id) >= threshold()) {
      const p = previous();
      const prev = p && usable(p.source) ? p : { ...DEFAULT };
      insert({ source: prev.source, position: prev.position, color: prev.color, changedBy: null, action: 'reverted' });
      broadcast(null, 'reverted');
    } else {
      broadcast(a.user.id, 'voted');
    }
    return state();
  });

  app.put('/api/admin/wallpaper', async (req) => {
    requireAdmin(ctx, req);
    const b = AdminWallpaperBody.parse(req.body);
    if (b.locked !== undefined) setSetting(db, 'wallpaper_locked', b.locked ? '1' : '0');
    if (b.cooldownMin !== undefined) setSetting(db, 'wallpaper_cooldown_min', String(b.cooldownMin));
    if (b.threshold !== undefined) setSetting(db, 'wallpaper_vote_threshold', String(b.threshold));
    broadcast(null, 'settings');
    return state();
  });
}
