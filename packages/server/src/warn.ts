import { refill, SEND_CAPACITY, type SendRate, sendCost } from '@mol/shared/rate';
import type { Db } from './db.ts';

const DECAY_PER_MS = 5 / (15 * 60 * 1000);
export const WARN_NAMED = 10;
export const WARN_ANON = 3;
export const KICK_MS = 5 * 60 * 1000;
/** Warning is only allowed if the target messaged you within this window. */
export const WARN_WINDOW_MS = 60 * 60 * 1000;

export function currentWarning(level: number, at: number, now = Date.now()): number {
  return Math.max(0, level - (now - at) * DECAY_PER_MS);
}

export function warningOf(db: Db, userId: string, now = Date.now()): number {
  const row = db.prepare('SELECT warning, warning_at FROM users WHERE id = ?').get(userId) as
    | { warning: number; warning_at: number }
    | undefined;
  return row ? Math.round(currentWarning(row.warning, row.warning_at, now)) : 0;
}

/**
 * Token bucket that gets stricter as the warning level rises:
 * at 0% a message costs 1 token, at 100% it costs 5. The bucket holds 10 and refills 1/sec.
 */
export class SendThrottle {
  private buckets = new Map<string, { tokens: number; at: number }>();
  /** The bucket right now (refilled), without spending anything. */
  state(userId: string, warning: number, now = Date.now()): SendRate {
    const b = this.buckets.get(userId) ?? { tokens: SEND_CAPACITY, at: now };
    b.tokens = refill({ ...b, cost: 0 }, now);
    b.at = now;
    this.buckets.set(userId, b);
    return { tokens: b.tokens, cost: sendCost(warning), at: now };
  }
  allow(userId: string, warning: number, now = Date.now()): boolean {
    const s = this.state(userId, warning, now);
    if (s.tokens < s.cost) return false;
    this.buckets.get(userId)!.tokens -= s.cost;
    return true;
  }
}
