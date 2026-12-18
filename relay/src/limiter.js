'use strict';
// Failure limiter for the relay (enrol codes, agent logins): N failures per window lock the key out for a while.
// Kept here, not imported from src/server, so relay/src depends only on `ws` and its own files and can be moved or packaged alone.
class RateLimiter {
  constructor({ maxFailures = 5, windowMs = 15 * 60 * 1000, lockMs = 15 * 60 * 1000, now = Date.now } = {}) {
    Object.assign(this, { maxFailures, windowMs, lockMs, now });
    this.map = new Map();
  }
  /** Seconds until the key may try again, or 0. */
  retryAfter(key) {
    const e = this.map.get(key);
    if (!e || !e.lockedUntil) return 0;
    const left = e.lockedUntil - this.now();
    if (left <= 0) { this.map.delete(key); return 0; }
    return Math.ceil(left / 1000);
  }
  fail(key) {
    const t = this.now(); let e = this.map.get(key);
    if (!e || t - e.first > this.windowMs) e = { count: 0, first: t, lockedUntil: 0 };
    e.count += 1;
    if (e.count >= this.maxFailures) e.lockedUntil = t + this.lockMs;
    this.map.set(key, e);
    if (this.map.size > 5000) this.sweep();
  }
  success(key) { this.map.delete(key); }
  sweep() { const t = this.now(); for (const [k, e] of this.map) if (t - e.first > this.windowMs && (!e.lockedUntil || e.lockedUntil <= t)) this.map.delete(k); }
}
module.exports = { RateLimiter };
