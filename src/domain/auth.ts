import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DomainError } from './errors';

/** Hash a password with scrypt and a random 16-byte salt. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, expectedHex] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** All bearer tokens and session cookies are stored only as SHA-256 hashes. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateToken(prefix = 'tg_'): string {
  return prefix + randomBytes(32).toString('base64url');
}

export function newId(prefix: string): string {
  return prefix + randomBytes(10).toString('hex');
}

/** In-process sliding-window rate limiter for login and eval token creation. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, now = Date.now()): void {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.maxAttempts) {
      this.hits.set(key, recent);
      throw new DomainError(
        'RATE_LIMITED',
        'Too many attempts. Please try again shortly.',
        `Wait ${Math.ceil(this.windowMs / 60_000)} minute(s) before retrying.`,
      );
    }
    recent.push(now);
    this.hits.set(key, recent);
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}

export const loginRateLimiter = new RateLimiter(5, 15 * 60_000);
export const evalTokenRateLimiter = new RateLimiter(20, 10 * 60_000);
