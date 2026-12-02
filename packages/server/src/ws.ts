import type { FastifyInstance } from 'fastify';
import { ClientWs } from '@mol/shared/protocol';
import { COOKIE, type Ctx, sessionFromToken, toMe } from './session.ts';
import { warningOf } from './warn.ts';

export function wsRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, hub } = ctx;
  const allowedOrigin = new URL(ctx.cfg.publicUrl).origin;

  app.get('/ws', { websocket: true }, (socket, req) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    const sameHost = !!origin && !!host && new URL(origin).host === host;
    if (origin && origin !== allowedOrigin && !sameHost) {
      socket.close(4003, 'bad origin');
      return;
    }
    const auth = sessionFromToken(ctx, req.cookies[COOKIE]);
    if (!auth) {
      socket.close(4001, 'not signed in');
      return;
    }
    if (auth.user.kicked_until > Date.now()) {
      socket.send(JSON.stringify({ t: 'kicked', until: auth.user.kicked_until }));
      socket.close(4002, 'kicked');
      return;
    }
    const userId = auth.user.id;
    const sessionId = auth.sessionId;
    const first = hub.add(userId, socket, sessionId);
    socket.send(JSON.stringify({ t: 'hello', me: toMe(db, auth.user) }));
    socket.send(JSON.stringify({ t: 'rate', ...ctx.throttle.state(userId, warningOf(db, userId)) }));
    if (first) hub.broadcastPresence(userId);

    // Live game traffic budget per connection: a 60-message burst, refilling at 30 per second.
    let relayTokens = 60;
    let relayAt = Date.now();

    let alive = true;
    socket.on('pong', () => (alive = true));
    const beat = setInterval(() => {
      if (!alive) return socket.terminate();
      // Revoked or expired sessions lose their live connection too.
      if (!db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sessionId)) return socket.close(4001, 'session ended');
      alive = false;
      socket.ping();
    }, 25_000);

    socket.on('message', (raw) => {
      let msg;
      try {
        msg = ClientWs.parse(JSON.parse(String(raw)));
      } catch {
        socket.send(JSON.stringify({ t: 'error', code: 'bad_message' }));
        return;
      }
      switch (msg.t) {
        case 'ping':
          socket.send(JSON.stringify({ t: 'pong' }));
          break;
        case 'pg-join': {
          const r = ctx.lobbies.join(userId, msg.game, msg.room, msg.mode, socket);
          if (r !== 'ok') socket.send(JSON.stringify({ t: 'pg-error', game: msg.game, room: msg.room, code: r }));
          break;
        }
        case 'pg-leave':
          ctx.lobbies.leave(userId, msg.game, msg.room, socket);
          break;
        case 'pg-in':
          ctx.lobbies.input(userId, msg.game, msg.room, msg.input);
          break;
        case 'relay': {
          const now = Date.now();
          relayTokens = Math.min(60, relayTokens + ((now - relayAt) / 1000) * 30);
          relayAt = now;
          if (relayTokens < 1) break;
          relayTokens -= 1;
          const members = (
            db.prepare('SELECT user_id FROM members WHERE conv_id = ?').all(msg.convId) as { user_id: string }[]
          ).map((r) => r.user_id);
          if (!members.includes(userId)) break;
          // Forwarded as-is (it's encrypted and signed by the sender) and never stored.
          const out = { t: 'relay' as const, convId: msg.convId, senderId: userId, id: msg.id, epochId: msg.epochId, nonce: msg.nonce, ct: msg.ct, sig: msg.sig };
          for (const m of members) if (m !== userId && !hub.blockedEither(m, userId)) hub.send(m, out);
          break;
        }
        case 'visible':
          hub.setVisible(socket, msg.visible);
          break;
        case 'status':
          hub.setStatus(userId, { away: msg.away, idleSince: msg.idleSince });
          hub.broadcastPresence(userId);
          break;
        case 'typing': {
          const members = (
            db.prepare('SELECT user_id FROM members WHERE conv_id = ?').all(msg.convId) as { user_id: string }[]
          ).map((r) => r.user_id);
          if (!members.includes(userId)) break;
          for (const m of members) {
            if (m !== userId && !hub.blockedEither(m, userId)) {
              hub.send(m, { t: 'typing', convId: msg.convId, userId, state: msg.state });
            }
          }
          break;
        }
      }
    });

    socket.on('close', (code) => {
      clearInterval(beat);
      // 1000: the app signed off; 4001-4003: signed out, kicked or disabled. Anything else is a dropped
      // connection, which gets a grace period so phones going to the background don't "sign off".
      const immediate = code === 1000 || (code >= 4001 && code <= 4003);
      if (hub.remove(userId, socket, immediate)) hub.broadcastPresence(userId);
      // Games need a live connection: leave the lobby when the last one closes.
      ctx.lobbies.dropConn(userId, socket);
      if (!hub.isConnected(userId)) ctx.lobbies.leaveAll(userId);
    });
  });
}
