import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const fail = (status: number, code: string, extra?: Record<string, unknown>): never => {
  throw new HttpError(status, code, extra);
};

export function newId(): string {
  return crypto.randomBytes(16).toString('base64url');
}

export function newToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('base64url');
}

/** Login keys are 32 random-looking bytes from Argon2id, so scrypt here is defense in depth. */
export function hashSecret(b64: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(Buffer.from(b64, 'base64'), salt, 32, { N: 16384, r: 8, p: 1 });
  return `${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifySecret(b64: string, stored: string): boolean {
  const [saltB64, hashB64] = stored.split('$');
  if (!saltB64 || !hashB64) return false;
  const hash = crypto.scryptSync(Buffer.from(b64, 'base64'), Buffer.from(saltB64, 'base64'), 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return crypto.timingSafeEqual(hash, Buffer.from(hashB64, 'base64'));
}

/** Simple in-memory limiter: at most `max` events per `windowMs` per key. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private max: number,
    private windowMs: number,
  ) {}
  allow(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    return true;
  }
  reset(key: string): void {
    this.hits.delete(key);
  }
}
