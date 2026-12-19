/**
 * In-memory sliding-window rate limiter for identity endpoints.
 * 
 * Simple enough for household scale (~6 users); no external dependencies.
 * Each key (e.g., IP + endpoint) gets a sliding window of timestamps.
 */

export interface RateLimitOptions {
  /** Maximum requests allowed in the window */
  readonly maxRequests: number;
  /** Window size in milliseconds */
  readonly windowMs: number;
}

interface WindowEntry {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private windows = new Map<string, WindowEntry>();
  private readonly options: Required<RateLimitOptions>;

  constructor(options: RateLimitOptions) {
    this.options = {
      maxRequests: options.maxRequests,
      windowMs: options.windowMs || 60_000, // Default 1 minute
    };
  }

  /**
   * Check if a request is allowed. Returns true if allowed, false if rate limit exceeded.
   * Does NOT consume a slot — call consume() after checking.
   */
  isAllowed(key: string): boolean {
    const now = Date.now();
    const cutoff = now - this.options.windowMs;
    const entry = this.windows.get(key);

    if (!entry) return true;

    // Filter out old timestamps outside the window
    const recentTimestamps = entry.timestamps.filter(t => t > cutoff);
    
    return recentTimestamps.length < this.options.maxRequests;
  }

  /**
   * Record that a request was made for this key.
   */
  consume(key: string): void {
    const now = Date.now();
    const cutoff = now - this.options.windowMs;
    let entry = this.windows.get(key);

    if (!entry) {
      entry = { timestamps: [] };
      this.windows.set(key, entry);
    }

    // Add current timestamp and prune old ones
    entry.timestamps.push(now);
    entry.timestamps = entry.timestamps.filter(t => t > cutoff);

    // Clean up empty entries periodically (simple heuristic: every 100 consumes)
    if (this.windows.size > 1000 && Math.random() < 0.01) {
      this.cleanup();
    }
  }

  /**
   * Get remaining requests for a key in the current window.
   */
  remaining(key: string): number {
    const now = Date.now();
    const cutoff = now - this.options.windowMs;
    const entry = this.windows.get(key);

    if (!entry) return this.options.maxRequests;

    const recentCount = entry.timestamps.filter(t => t > cutoff).length;
    return Math.max(0, this.options.maxRequests - recentCount);
  }

  /**
   * Get seconds until the oldest request in the window expires.
   * Useful for Retry-After header.
   */
  retryAfterSeconds(key: string): number {
    const now = Date.now();
    const cutoff = now - this.options.windowMs;
    const entry = this.windows.get(key);

    if (!entry || entry.timestamps.length === 0) return 0;

    const oldest = entry.timestamps[0];
    const expiry = oldest + this.options.windowMs;
    return Math.max(0, Math.ceil((expiry - now) / 1000));
  }

  /**
   * Reset all state (for testing or admin use).
   */
  reset(): void {
    this.windows.clear();
  }

  private cleanup(): void {
    const now = Date.now();
    const cutoff = now - this.options.windowMs;
    
    for (const [key, entry] of this.windows.entries()) {
      entry.timestamps = entry.timestamps.filter(t => t > cutoff);
      if (entry.timestamps.length === 0) {
        this.windows.delete(key);
      }
    }
  }
}