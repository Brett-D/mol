import { generateVAPIDKeys, sendNotification } from 'web-push';
import type { Db } from './db.ts';
import { getSetting, setSetting } from './db.ts';

/**
 * Push endpoints come from the browser, so only real push services are accepted. Anything else
 * (internal hosts, other sites) would let a user make the server send requests on their behalf.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /^web\.push\.apple\.com$/, /(^|\.)push\.apple\.com$/];

export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  /** Conversation to open when the notification is tapped (an id, never content). */
  convId?: string;
}

export interface PushService {
  publicKey: string;
  /** Sends to everyone listed, at most once per conversation every few seconds per person. */
  notify(userIds: string[], payload: PushPayload): Promise<void>;
  /** Sends a test notification to one person's devices right away; returns how many devices it went to. */
  test(userId: string): Promise<number>;
}

/** A burst of messages in one conversation gives one notification, not one per message. */
export const PUSH_THROTTLE_MS = 15_000;

export class PushThrottle {
  private last = new Map<string, number>();
  allow(userId: string, tag: string, now = Date.now()): boolean {
    const k = `${userId}:${tag}`;
    const prev = this.last.get(k);
    if (prev !== undefined && now - prev < PUSH_THROTTLE_MS) return false;
    this.last.set(k, now);
    if (this.last.size > 5000) for (const [key, at] of this.last) if (now - at > PUSH_THROTTLE_MS) this.last.delete(key);
    return true;
  }
}

/** Web Push carries no message content, only a generic "new message" nudge. VAPID keys live in the database. */
export function createPush(db: Db, subject: string, log: { warn: (o: unknown, m?: string) => void }): PushService {
  let pub = getSetting(db, 'vapid_public');
  let priv = getSetting(db, 'vapid_private');
  if (!pub || !priv) {
    const keys = generateVAPIDKeys();
    pub = keys.publicKey;
    priv = keys.privateKey;
    setSetting(db, 'vapid_public', pub);
    setSetting(db, 'vapid_private', priv);
  }
  const vapid = { subject: subject.startsWith('http://localhost') ? 'mailto:admin@mol.invalid' : subject, publicKey: pub, privateKey: priv };
  const throttle = new PushThrottle();

  /** Conversations with unread messages, for the app icon badge (a number, no content). */
  const unread = (userId: string) =>
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM members m
           WHERE m.user_id = ? AND (SELECT MAX(seq) FROM messages WHERE conv_id = m.conv_id) > COALESCE(m.last_read, 0)`,
        )
        .get(userId) as { n: number }
    ).n;

  async function sendTo(userId: string, payload: PushPayload): Promise<number> {
    const subs = (db.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?').all(userId) as {
      endpoint: string;
      p256dh: string;
      auth: string;
    }[]).filter((s) => isPushEndpoint(s.endpoint));
    if (!subs.length) return 0;
    const body = JSON.stringify({ ...payload, unread: unread(userId) });
    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
            vapidDetails: vapid,
            TTL: 3600,
            urgency: 'high',
          });
          sent++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(s.endpoint);
          else log.warn({ err: String(e) }, 'push failed');
        }
      }),
    );
    return sent;
  }

  return {
    publicKey: pub,
    async notify(userIds, payload) {
      const tag = payload.tag ?? 'mol';
      await Promise.all(userIds.filter((u) => throttle.allow(u, tag)).map((u) => sendTo(u, payload)));
    },
    test(userId) {
      return sendTo(userId, { title: 'MOL', body: 'Notifications are working. 🎉', tag: 'mol-test' });
    },
  };
}