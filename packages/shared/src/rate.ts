/**
 * The send-rate bucket (like AIM's): 10 tokens that refill at 1 per second, and each message costs
 * 1 + warning/25 tokens, so being warned means fewer messages in a burst. The server enforces it;
 * the client draws the same numbers as the bars under Send.
 */
export const SEND_CAPACITY = 10;
export const SEND_REFILL_PER_SEC = 1;
export const METER_BARS = 10;

export interface SendRate {
  tokens: number;
  /** Tokens one message costs at the current warning level. */
  cost: number;
  /** When `tokens` was measured (ms since epoch). */
  at: number;
}

export const sendCost = (warning: number): number => 1 + warning / 25;

export function refill(r: SendRate, now: number): number {
  return Math.min(SEND_CAPACITY, r.tokens + (Math.max(0, now - r.at) / 1000) * SEND_REFILL_PER_SEC);
}

/** Bars to light: messages you can send right now, out of 10 (a warning shrinks the full meter too). */
export function meterLevel(tokens: number, cost: number): number {
  const messages = tokens / cost;
  return Math.max(0, Math.min(METER_BARS, Math.round((messages / SEND_CAPACITY) * METER_BARS)));
}

export function meterColor(level: number): 'ok' | 'low' | 'crit' {
  return level <= 2 ? 'crit' : level <= 5 ? 'low' : 'ok';
}

/** Milliseconds until one more message is allowed (0 = you can send now). */
export function waitMs(r: SendRate, now: number): number {
  const t = refill(r, now);
  return t >= r.cost ? 0 : Math.ceil(((r.cost - t) / SEND_REFILL_PER_SEC) * 1000);
}
