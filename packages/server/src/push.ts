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

export interface PushService {
  publicKey: string;
  notify(userIds: string[], payload: { title: string; body: string; tag?: string }): Promise<void>;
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

  return {
    publicKey: pub,
    async notify(userIds, payload) {
      if (userIds.length === 0) return;
      const subs = db
        .prepare(
          `SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id IN (${userIds.map(() => '?').join(',')})`,
        )
        .all(...userIds) as { endpoint: string; p256dh: string; auth: string }[];
      const valid = subs.filter((s) => isPushEndpoint(s.endpoint));
      await Promise.all(
        valid.map(async (s) => {
          try {
            await sendNotification(
              { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
              JSON.stringify(payload),
              { vapidDetails: vapid, TTL: 3600, urgency: 'high' },
            );
          } catch (e) {
            const status = (e as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(s.endpoint);
            else log.warn({ err: String(e) }, 'push failed');
          }
        }),
      );
    },
  };
}
