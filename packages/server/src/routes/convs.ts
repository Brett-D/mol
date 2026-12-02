import type { FastifyInstance } from 'fastify';
import {
  AdmitBody,
  EpochBody,
  FileCommitBody,
  FileCreateBody,
  ImBody,
  InviteBody,
  JoinBody,
  LinkCreateBody,
  MessageBody,
  ReadBody,
  RoomBody,
  type Conversation,
  type ConvState,
  type EpochKeyRow,
  type JoinRequest,
  type RoomLink,
  type WireMessage,
} from '@mol/shared/protocol';
import { FILE_CHUNK_BYTES, MAX_FILE_BYTES, MAX_MESSAGE_CT_BYTES } from '@mol/shared/names';
import { tx } from '../db.ts';
import { type Ctx, getUser, requireUser } from '../session.ts';
import { fail, newId, RateLimiter } from '../util.ts';
import { warningOf } from '../warn.ts';

interface ConvRow {
  id: string;
  type: 'im' | 'room';
  name: string | null;
  created_by: string;
  created_at: number;
}

interface MsgRow {
  seq: number;
  id: string;
  conv_id: string;
  sender_id: string;
  epoch_id: string;
  nonce: string;
  ct: string;
  sig: string;
  created_at: number;
}

export function toWireMsg(r: MsgRow): WireMessage {
  return {
    seq: r.seq,
    id: r.id,
    convId: r.conv_id,
    senderId: r.sender_id,
    epochId: r.epoch_id,
    nonce: r.nonce,
    ct: r.ct,
    sig: r.sig,
    createdAt: r.created_at,
  };
}

export function convRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, hub } = ctx;

  const getConv = (id: string) =>
    db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as unknown as ConvRow | undefined;
  const memberIds = (convId: string) =>
    (db.prepare('SELECT user_id FROM members WHERE conv_id = ? ORDER BY joined_at').all(convId) as { user_id: string }[]).map(
      (r) => r.user_id,
    );
  const pendingIds = (convId: string) =>
    (db.prepare('SELECT user_id FROM room_invites WHERE conv_id = ?').all(convId) as { user_id: string }[]).map(
      (r) => r.user_id,
    );
  const isMember = (convId: string, userId: string) =>
    !!db.prepare('SELECT 1 FROM members WHERE conv_id = ? AND user_id = ?').get(convId, userId);

  function requireMember(convId: string, userId: string): ConvRow {
    const c = getConv(convId);
    if (!c || !isMember(convId, userId)) return fail(404, 'no_such_conversation');
    return c;
  }

  function toConv(c: ConvRow, viewerId: string): Conversation {
    const last = db.prepare('SELECT MAX(seq) AS s FROM messages WHERE conv_id = ?').get(c.id) as { s: number | null };
    const read = db.prepare('SELECT last_read FROM members WHERE conv_id = ? AND user_id = ?').get(c.id, viewerId) as
      | { last_read: number }
      | undefined;
    return {
      id: c.id,
      type: c.type,
      name: c.name,
      createdBy: c.created_by,
      createdAt: c.created_at,
      members: memberIds(c.id),
      pending: pendingIds(c.id),
      lastSeq: last.s ?? 0,
      lastRead: read?.last_read ?? 0,
    };
  }

  function pushConvToAll(convId: string, extra: string[] = []): void {
    const c = getConv(convId);
    if (!c) return;
    for (const uid of new Set([...memberIds(convId), ...extra])) {
      if (isMember(convId, uid)) hub.send(uid, { t: 'conv', conv: toConv(c, uid) });
    }
  }

  /** Everyone who must be able to read new messages: members plus invited-but-not-yet-joined users. */
  function recipients(convId: string): { userId: string; keyVersion: number }[] {
    return db
      .prepare(
        `SELECT u.id AS userId, u.key_version AS keyVersion FROM users u
         WHERE u.id IN (SELECT user_id FROM members WHERE conv_id = ? UNION SELECT user_id FROM room_invites WHERE conv_id = ?)
         ORDER BY u.id`,
      )
      .all(convId, convId) as { userId: string; keyVersion: number }[];
  }

  function covered(epochId: string): { userId: string; keyVersion: number }[] {
    return db
      .prepare('SELECT user_id AS userId, key_version AS keyVersion FROM epoch_keys WHERE epoch_id = ? ORDER BY user_id')
      .all(epochId) as { userId: string; keyVersion: number }[];
  }

  const sameSet = (a: { userId: string; keyVersion: number }[], b: { userId: string; keyVersion: number }[]) =>
    a.length === b.length && a.every((x, i) => x.userId === b[i].userId && x.keyVersion === b[i].keyVersion);

  function insertEpoch(convId: string, creatorId: string, epoch: { id: string; wraps: { userId: string; keyVersion: number; wrapped: string }[] }) {
    const want = recipients(convId);
    const got = [...epoch.wraps].sort((a, b) => (a.userId < b.userId ? -1 : 1)).map((w) => ({ userId: w.userId, keyVersion: w.keyVersion }));
    if (!sameSet(want, got)) fail(409, 'recipients_changed', { recipients: want });
    if (db.prepare('SELECT 1 FROM epochs WHERE id = ?').get(epoch.id)) fail(409, 'epoch_exists');
    const ord = (db.prepare('SELECT COALESCE(MAX(ord), 0) + 1 AS o FROM epochs WHERE conv_id = ?').get(convId) as { o: number }).o;
    db.prepare('INSERT INTO epochs (id, conv_id, creator_id, created_at, ord) VALUES (?, ?, ?, ?, ?)').run(
      epoch.id,
      convId,
      creatorId,
      Date.now(),
      ord,
    );
    const ins = db.prepare('INSERT INTO epoch_keys (epoch_id, user_id, key_version, wrapped) VALUES (?, ?, ?, ?)');
    for (const w of epoch.wraps) ins.run(epoch.id, w.userId, w.keyVersion, w.wrapped);
  }

  app.get('/api/conversations', async (req) => {
    const a = requireUser(ctx, req);
    const rows = db
      .prepare('SELECT c.* FROM conversations c JOIN members m ON m.conv_id = c.id WHERE m.user_id = ?')
      .all(a.user.id) as unknown as ConvRow[];
    return rows.map((c) => toConv(c, a.user.id));
  });

  app.get('/api/invites', async (req) => {
    const a = requireUser(ctx, req);
    return db
      .prepare(
        `SELECT i.conv_id AS convId, c.name AS name, i.inviter_id AS inviterId, i.message AS message, i.created_at AS createdAt
         FROM room_invites i JOIN conversations c ON c.id = i.conv_id WHERE i.user_id = ?`,
      )
      .all(a.user.id);
  });

  app.post('/api/conversations/im', async (req) => {
    const a = requireUser(ctx, req);
    const b = ImBody.parse(req.body);
    const other = getUser(db, b.userId);
    if (!other || other.disabled || other.id === a.user.id) return fail(404, 'no_such_user');
    const key = [a.user.id, other.id].sort().join(':');
    const existing = db.prepare('SELECT * FROM conversations WHERE im_key = ?').get(key) as unknown as ConvRow | undefined;
    if (existing) return toConv(existing, a.user.id);
    const id = newId();
    const now = Date.now();
    tx(db, () => {
      db.prepare('INSERT INTO conversations (id, type, name, im_key, created_by, created_at) VALUES (?, ?, NULL, ?, ?, ?)').run(
        id,
        'im',
        key,
        a.user.id,
        now,
      );
      const ins = db.prepare('INSERT INTO members (conv_id, user_id, joined_at) VALUES (?, ?, ?)');
      ins.run(id, a.user.id, now);
      ins.run(id, other.id, now);
    });
    pushConvToAll(id);
    return toConv(getConv(id)!, a.user.id);
  });

  app.post('/api/conversations/room', async (req) => {
    const a = requireUser(ctx, req);
    const b = RoomBody.parse(req.body);
    const id = newId();
    const now = Date.now();
    tx(db, () => {
      db.prepare('INSERT INTO conversations (id, type, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id,
        'room',
        b.name.trim(),
        a.user.id,
        now,
      );
      db.prepare('INSERT INTO members (conv_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, a.user.id, now);
      insertEpoch(id, a.user.id, b.epoch);
    });
    return toConv(getConv(id)!, a.user.id);
  });

  app.get('/api/conversations/:id/state', async (req): Promise<ConvState> => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    const latest = db
      .prepare('SELECT id, creator_id FROM epochs WHERE conv_id = ? ORDER BY ord DESC LIMIT 1')
      .get(c.id) as { id: string; creator_id: string } | undefined;
    return {
      recipients: recipients(c.id),
      latestEpoch: latest ? { id: latest.id, creatorId: latest.creator_id, covered: covered(latest.id) } : null,
    };
  });

  app.post('/api/conversations/:id/epochs', async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    const b = EpochBody.parse(req.body);
    tx(db, () => insertEpoch(c.id, a.user.id, b));
    return { ok: true };
  });

  app.get('/api/conversations/:id/keys', async (req): Promise<EpochKeyRow[]> => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    return db
      .prepare(
        `SELECT e.id AS epochId, e.creator_id AS creatorId, e.created_at AS createdAt, k.key_version AS keyVersion, k.wrapped AS wrapped
         FROM epochs e JOIN epoch_keys k ON k.epoch_id = e.id
         WHERE e.conv_id = ? AND k.user_id = ? ORDER BY e.ord`,
      )
      .all(c.id, a.user.id) as unknown as EpochKeyRow[];
  });

  app.post('/api/conversations/:id/invite', async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    if (c.type !== 'room') fail(400, 'not_a_room');
    const b = InviteBody.parse(req.body);
    const target = getUser(db, b.userId);
    if (!target || target.disabled) return fail(404, 'no_such_user');
    if (isMember(c.id, target.id) || pendingIds(c.id).includes(target.id)) fail(409, 'already_invited');
    if (hub.blockedEither(a.user.id, target.id)) fail(403, 'unavailable');
    const epochIds = new Set(
      (db.prepare('SELECT id FROM epochs WHERE conv_id = ?').all(c.id) as { id: string }[]).map((r) => r.id),
    );
    for (const w of b.wraps) {
      if (!epochIds.has(w.epochId)) fail(400, 'bad_epoch');
      if (w.keyVersion !== target.key_version) fail(409, 'recipients_changed');
    }
    const now = Date.now();
    tx(db, () => {
      db.prepare('INSERT INTO room_invites (conv_id, user_id, inviter_id, message, created_at) VALUES (?, ?, ?, ?, ?)').run(
        c.id,
        target.id,
        a.user.id,
        b.message,
        now,
      );
      const ins = db.prepare(
        'INSERT OR REPLACE INTO epoch_keys (epoch_id, user_id, key_version, wrapped) VALUES (?, ?, ?, ?)',
      );
      for (const w of b.wraps) ins.run(w.epochId, target.id, w.keyVersion, w.wrapped);
    });
    hub.send(target.id, {
      t: 'invite',
      invite: { convId: c.id, name: c.name ?? 'Chat', inviterId: a.user.id, message: b.message, createdAt: now },
    });
    pushConvToAll(c.id);
    void ctx.push.notify(hub.isActive(target.id) ? [] : [target.id], {
      title: 'MOL',
      body: 'You have been invited to a chat',
      tag: 'invite',
    });
    return { ok: true };
  });

  app.post('/api/conversations/:id/accept', async (req) => {
    const a = requireUser(ctx, req);
    const convId = (req.params as { id: string }).id;
    const r = db.prepare('DELETE FROM room_invites WHERE conv_id = ? AND user_id = ?').run(convId, a.user.id);
    if (r.changes !== 1) fail(404, 'no_invite');
    db.prepare('INSERT INTO members (conv_id, user_id, joined_at) VALUES (?, ?, ?)').run(convId, a.user.id, Date.now());
    pushConvToAll(convId);
    return toConv(getConv(convId)!, a.user.id);
  });

  app.post('/api/conversations/:id/decline', async (req) => {
    const a = requireUser(ctx, req);
    const convId = (req.params as { id: string }).id;
    tx(db, () => {
      const r = db.prepare('DELETE FROM room_invites WHERE conv_id = ? AND user_id = ?').run(convId, a.user.id);
      if (r.changes !== 1) fail(404, 'no_invite');
      db.prepare('DELETE FROM epoch_keys WHERE user_id = ? AND epoch_id IN (SELECT id FROM epochs WHERE conv_id = ?)').run(
        a.user.id,
        convId,
      );
    });
    pushConvToAll(convId);
    return { ok: true };
  });

  app.post('/api/conversations/:id/leave', async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    if (c.type !== 'room') fail(400, 'not_a_room');
    db.prepare('DELETE FROM members WHERE conv_id = ? AND user_id = ?').run(c.id, a.user.id);
    hub.send(a.user.id, { t: 'conv-gone', convId: c.id });
    if (memberIds(c.id).length === 0) {
      await deleteConversation(ctx, c.id);
    } else {
      pushConvToAll(c.id);
    }
    return { ok: true };
  });

  app.get('/api/conversations/:id/messages', async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    const q = req.query as { before?: string; limit?: string };
    const before = q.before ? Number(q.before) : Number.MAX_SAFE_INTEGER;
    const limit = Math.min(200, Math.max(1, Number(q.limit ?? 50)));
    const rows = db
      .prepare('SELECT * FROM messages WHERE conv_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?')
      .all(c.id, before, limit) as unknown as MsgRow[];
    return rows.reverse().map(toWireMsg);
  });

  app.get('/api/sync', async (req) => {
    const a = requireUser(ctx, req);
    const since = Number((req.query as { since?: string }).since ?? 0);
    const rows = db
      .prepare(
        `SELECT m.* FROM messages m JOIN members mb ON mb.conv_id = m.conv_id AND mb.user_id = ?
         WHERE m.seq > ? ORDER BY m.seq LIMIT 500`,
      )
      .all(a.user.id, since) as unknown as MsgRow[];
    return rows.map(toWireMsg);
  });

  app.post('/api/conversations/:id/messages', { bodyLimit: 200 * 1024 }, async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    const b = MessageBody.parse(req.body);
    if (b.ct.length > (MAX_MESSAGE_CT_BYTES * 4) / 3 + 4) fail(413, 'too_big');
    const others = memberIds(c.id).filter((u) => u !== a.user.id);
    if (c.type === 'im' && others.some((o) => hub.blockedEither(a.user.id, o))) fail(403, 'unavailable');
    const warning = warningOf(db, a.user.id);
    const allowed = ctx.throttle.allow(a.user.id, warning);
    // Tell every device of the sender where the bucket is, so the bars under Send match the server.
    hub.send(a.user.id, { t: 'rate', ...ctx.throttle.state(a.user.id, warning) });
    if (!allowed) fail(429, 'rate_limited');
    const ep = db.prepare('SELECT id FROM epochs WHERE id = ? AND conv_id = ?').get(b.epochId, c.id);
    if (!ep) fail(409, 'recipients_changed', { recipients: recipients(c.id) });
    // The epoch key must be shared with exactly the current recipients, so removed members can't read new messages.
    if (!sameSet(recipients(c.id), covered(b.epochId))) fail(409, 'recipients_changed', { recipients: recipients(c.id) });
    const now = Date.now();
    let seq = 0;
    try {
      const r = db
        .prepare(
          'INSERT INTO messages (id, conv_id, sender_id, epoch_id, nonce, ct, sig, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(b.id, c.id, a.user.id, b.epochId, b.nonce, b.ct, b.sig, now);
      seq = Number(r.lastInsertRowid);
    } catch (e) {
      if (String(e).includes('UNIQUE')) {
        const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(b.id) as unknown as MsgRow;
        if (row.sender_id === a.user.id && row.conv_id === c.id) return toWireMsg(row);
        fail(409, 'duplicate_id');
      }
      throw e;
    }
    const msg: WireMessage = { seq, id: b.id, convId: c.id, senderId: a.user.id, epochId: b.epochId, nonce: b.nonce, ct: b.ct, sig: b.sig, createdAt: now };
    db.prepare('UPDATE members SET last_read = ? WHERE conv_id = ? AND user_id = ?').run(seq, c.id, a.user.id);
    for (const uid of memberIds(c.id)) hub.send(uid, { t: 'msg', msg });
    const away = others.filter((u) => !hub.isActive(u));
    void ctx.push.notify(away, { title: 'MOL', body: c.type === 'im' ? 'You have a new IM' : 'New message in a chat', tag: c.id, convId: c.id });
    return msg;
  });

  app.post('/api/conversations/:id/read', async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    const b = ReadBody.parse(req.body);
    db.prepare('UPDATE members SET last_read = MAX(last_read, ?) WHERE conv_id = ? AND user_id = ?').run(b.seq, c.id, a.user.id);
    return { ok: true };
  });

  // ---- Room share links and join requests ----
  // The server only records who wants in. A member's client checks the link proof (or, for
  // auto-join rooms, that the person is a real new member) and hands over the room keys itself.

  const notifyJoin = (convId: string) => {
    for (const uid of memberIds(convId)) hub.send(uid, { t: 'join-request', convId });
  };

  app.post('/api/conversations/:id/links', async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    if (c.type !== 'room') fail(400, 'not_a_room');
    const b = LinkCreateBody.parse(req.body);
    const now = Date.now();
    const expiresAt = now + b.expiresDays * 24 * 60 * 60 * 1000;
    db.prepare('INSERT INTO room_links (id, conv_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
      b.id,
      c.id,
      a.user.id,
      now,
      expiresAt,
    );
    return { id: b.id, createdBy: a.user.id, createdAt: now, expiresAt } satisfies RoomLink;
  });

  app.get('/api/conversations/:id/links', async (req): Promise<RoomLink[]> => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    return db
      .prepare(
        `SELECT id, created_by AS createdBy, created_at AS createdAt, expires_at AS expiresAt FROM room_links
         WHERE conv_id = ? AND revoked = 0 AND expires_at > ? ORDER BY created_at DESC`,
      )
      .all(c.id, Date.now()) as unknown as RoomLink[];
  });

  app.delete('/api/conversations/:id/links/:linkId', async (req) => {
    const a = requireUser(ctx, req);
    const { id, linkId } = req.params as { id: string; linkId: string };
    const c = requireMember(id, a.user.id);
    db.prepare('UPDATE room_links SET revoked = 1 WHERE id = ? AND conv_id = ?').run(linkId, c.id);
    db.prepare("DELETE FROM join_requests WHERE conv_id = ? AND kind = 'link' AND link_id = ?").run(c.id, linkId);
    return { ok: true };
  });

  const linkPeek = new RateLimiter(60, 60 * 1000);
  app.get('/api/room-links/:linkId', async (req) => {
    if (!linkPeek.allow(req.ip)) fail(429, 'slow_down');
    const link = validLink(ctx, (req.params as { linkId: string }).linkId);
    return link ? { valid: true, name: link.name } : { valid: false, name: null };
  });

  app.post('/api/room-links/:linkId/join', async (req) => {
    const a = requireUser(ctx, req);
    const b = JoinBody.parse(req.body);
    const link = validLink(ctx, (req.params as { linkId: string }).linkId);
    if (!link) return fail(404, 'link_expired');
    if (isMember(link.convId, a.user.id)) return { convId: link.convId, name: link.name, status: 'member' };
    db.prepare(
      `INSERT INTO join_requests (conv_id, user_id, kind, link_id, proof, created_at) VALUES (?, ?, 'link', ?, ?, ?)
       ON CONFLICT(conv_id, user_id) DO UPDATE SET kind = 'link', link_id = excluded.link_id, proof = excluded.proof`,
    ).run(link.convId, a.user.id, link.id, b.proof, Date.now());
    notifyJoin(link.convId);
    return { convId: link.convId, name: link.name, status: 'pending' };
  });

  app.get('/api/join-requests', async (req): Promise<JoinRequest[]> => {
    const a = requireUser(ctx, req);
    return db
      .prepare(
        `SELECT j.conv_id AS convId, j.user_id AS userId, j.kind, j.link_id AS linkId, j.proof, j.created_at AS createdAt
         FROM join_requests j JOIN members m ON m.conv_id = j.conv_id AND m.user_id = ?`,
      )
      .all(a.user.id) as unknown as JoinRequest[];
  });

  app.get('/api/my-joins', async (req) => {
    const a = requireUser(ctx, req);
    return db
      .prepare(
        `SELECT j.conv_id AS convId, c.name AS name, j.kind FROM join_requests j
         JOIN conversations c ON c.id = j.conv_id WHERE j.user_id = ?`,
      )
      .all(a.user.id);
  });

  app.post('/api/conversations/:id/admit', async (req) => {
    const a = requireUser(ctx, req);
    const c = requireMember((req.params as { id: string }).id, a.user.id);
    const b = AdmitBody.parse(req.body);
    const target = getUser(db, b.userId);
    if (!target || target.disabled) return fail(404, 'no_such_user');
    // Admins may add anyone to an auto-join room directly; their browser supplies the room keys.
    const adminAdd = !!a.user.is_admin && !!db.prepare('SELECT 1 FROM conversations WHERE id = ? AND auto_join = 1').get(c.id);
    if (!adminAdd && !db.prepare('SELECT 1 FROM join_requests WHERE conv_id = ? AND user_id = ?').get(c.id, target.id)) {
      return fail(404, 'no_request');
    }
    const epochIds = new Set(
      (db.prepare('SELECT id FROM epochs WHERE conv_id = ?').all(c.id) as { id: string }[]).map((r) => r.id),
    );
    for (const w of b.wraps) {
      if (!epochIds.has(w.epochId)) fail(400, 'bad_epoch');
      if (w.keyVersion !== target.key_version) fail(409, 'recipients_changed');
    }
    tx(db, () => {
      const ins = db.prepare('INSERT OR REPLACE INTO epoch_keys (epoch_id, user_id, key_version, wrapped) VALUES (?, ?, ?, ?)');
      for (const w of b.wraps) ins.run(w.epochId, target.id, w.keyVersion, w.wrapped);
      db.prepare('INSERT OR IGNORE INTO members (conv_id, user_id, joined_at) VALUES (?, ?, ?)').run(c.id, target.id, Date.now());
      db.prepare('DELETE FROM join_requests WHERE conv_id = ? AND user_id = ?').run(c.id, target.id);
      db.prepare('DELETE FROM room_invites WHERE conv_id = ? AND user_id = ?').run(c.id, target.id);
    });
    pushConvToAll(c.id);
    return { ok: true };
  });

  app.delete('/api/conversations/:id/join-requests/:userId', async (req) => {
    const a = requireUser(ctx, req);
    const { id, userId } = req.params as { id: string; userId: string };
    const c = requireMember(id, a.user.id);
    db.prepare('DELETE FROM join_requests WHERE conv_id = ? AND user_id = ?').run(c.id, userId);
    return { ok: true };
  });

  // ---- Encrypted files ----

  interface FileRow {
    id: string;
    conv_id: string;
    uploader_id: string;
    size: number;
    committed: number;
  }
  const getFile = (id: string) => db.prepare('SELECT * FROM files WHERE id = ?').get(id) as unknown as FileRow | undefined;

  app.post('/api/files', async (req) => {
    const a = requireUser(ctx, req);
    const b = FileCreateBody.parse(req.body);
    requireMember(b.convId, a.user.id);
    if (b.size > MAX_FILE_BYTES + 1024 * 1024) fail(413, 'too_big');
    const id = newId();
    db.prepare('INSERT INTO files (id, conv_id, uploader_id, size, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      b.convId,
      a.user.id,
      b.size,
      Date.now(),
    );
    return { fileId: id, chunkSize: FILE_CHUNK_BYTES, upload: await ctx.store.uploadTarget(id) };
  });

  app.put('/api/files/:id/blocks/:n', { bodyLimit: FILE_CHUNK_BYTES + 1024 }, async (req) => {
    const a = requireUser(ctx, req);
    const { id, n } = req.params as { id: string; n: string };
    const f = getFile(id);
    if (!f || f.uploader_id !== a.user.id || f.committed) return fail(404, 'no_such_file');
    const idx = Number(n);
    if (!Number.isInteger(idx) || idx < 0 || idx > 2000) fail(400, 'bad_block');
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body)) fail(400, 'bad_block');
    await ctx.store.putBlock(id, idx, body);
    return { ok: true };
  });

  app.post('/api/files/:id/commit', async (req) => {
    const a = requireUser(ctx, req);
    const f = getFile((req.params as { id: string }).id);
    if (!f || f.uploader_id !== a.user.id || f.committed) return fail(404, 'no_such_file');
    const b = FileCommitBody.parse(req.body);
    const size = await ctx.store.commit(f.id, b.blocks).catch(() => fail(400, 'upload_incomplete'));
    db.prepare('UPDATE files SET committed = 1, size = ? WHERE id = ?').run(size, f.id);
    return { ok: true, size };
  });

  function readableFile(fileId: string, userId: string): FileRow {
    const f = getFile(fileId);
    if (!f || !f.committed || !isMember(f.conv_id, userId)) return fail(404, 'no_such_file');
    return f;
  }

  app.get('/api/files/:id/download', async (req) => {
    const a = requireUser(ctx, req);
    const f = readableFile((req.params as { id: string }).id, a.user.id);
    return { url: await ctx.store.downloadUrl(f.id), size: f.size };
  });

  app.get('/api/files/:id/data', async (req, reply) => {
    const a = requireUser(ctx, req);
    const f = readableFile((req.params as { id: string }).id, a.user.id);
    const { stream, size } = await ctx.store.openRead(f.id);
    reply.header('Content-Type', 'application/octet-stream').header('Content-Length', size);
    return reply.send(stream);
  });
}

export async function deleteConversation(ctx: Ctx, convId: string): Promise<void> {
  const files = ctx.db.prepare('SELECT id FROM files WHERE conv_id = ?').all(convId) as { id: string }[];
  ctx.db.prepare('DELETE FROM conversations WHERE id = ?').run(convId);
  for (const f of files) await ctx.store.delete(f.id).catch(() => undefined);
}

export function validLink(ctx: Ctx, linkId: string | undefined): { id: string; convId: string; name: string } | null {
  if (!linkId) return null;
  const row = ctx.db
    .prepare(
      `SELECT l.id, l.conv_id AS convId, c.name FROM room_links l JOIN conversations c ON c.id = l.conv_id
       WHERE l.id = ? AND l.revoked = 0 AND l.expires_at > ?`,
    )
    .get(linkId, Date.now()) as { id: string; convId: string; name: string } | undefined;
  return row ?? null;
}

/** Queues "please let me in" requests for every auto-join room; online members' clients admit them. */
export function queueAutoJoins(ctx: Ctx, userIds: string[], convIds?: string[]): void {
  const rooms = convIds ?? (ctx.db.prepare('SELECT id FROM conversations WHERE auto_join = 1').all() as { id: string }[]).map((r) => r.id);
  const ins = ctx.db.prepare(
    `INSERT OR IGNORE INTO join_requests (conv_id, user_id, kind, created_at)
     SELECT ?, ?, 'auto', ? WHERE NOT EXISTS (SELECT 1 FROM members WHERE conv_id = ? AND user_id = ?)`,
  );
  for (const convId of rooms) {
    for (const userId of userIds) ins.run(convId, userId, Date.now(), convId, userId);
    const members = ctx.db.prepare('SELECT user_id FROM members WHERE conv_id = ?').all(convId) as { user_id: string }[];
    for (const m of members) ctx.hub.send(m.user_id, { t: 'join-request', convId });
  }
}
