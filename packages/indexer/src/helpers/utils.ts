import {
  RATE_LIMIT_JITTER_MS,
  RATE_LIMIT_WINDOW_MS,
  REQUEST_TIMEOUT_MS,
  TRANSIENT_RETRY_ATTEMPTS,
  TRANSIENT_RETRY_DELAY_MS,
} from '../config.js';

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function hexToNumber(hex: string): number {
  return Number.parseInt(hex, 16);
}

// Shared rolling-window limiter. Callers reuse one instance so retries and
// pagination consume the same request budget as initial attempts.
export class RateLimiter {
  private timestamps: number[] = [];
  private pausedUntil = 0;

  constructor(
    private readonly calls: number,
    private readonly windowMs: number,
  ) {
    if (!Number.isInteger(calls) || calls <= 0 || !Number.isFinite(windowMs) || windowMs <= 0) {
      throw new Error('RateLimiter requires positive calls and windowMs values');
    }
  }

  // Holds every caller until `until`. A 429 means the upstream budget is
  // spent for everyone, so the other callers must not fire into it either.
  pauseUntil(until: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, until);
  }

  async acquire(): Promise<void> {
    while (true) {
      const now = Date.now();
      if (now < this.pausedUntil) {
        await sleep(this.pausedUntil - now);
        continue;
      }
      this.timestamps = this.timestamps.filter((timestamp) => now - timestamp < this.windowMs);

      if (this.timestamps.length < this.calls) {
        this.timestamps.push(now);
        return;
      }

      await sleep(this.windowMs - (now - this.timestamps[0]));
    }
  }
}

// A 429 from HyperSync has no Retry-After, but it usually carries
// x-ratelimit-reset: the seconds left in the window. The headers are
// optional, so without a valid reset value wait out a whole window.
function rateLimitDelayMs(res: Response): number {
  const reset = Number(res.headers.get('x-ratelimit-reset'));
  const waitMs = Number.isFinite(reset) && reset > 0 ? reset * 1000 : RATE_LIMIT_WINDOW_MS;
  return waitMs + Math.random() * RATE_LIMIT_JITTER_MS;
}

export type PostJsonResult = {
  ok: boolean;
  status: number;
  body: string;
  // 429s waited out before this response.
  rateLimited: number;
};

// POST with retries on network errors, 5xx and 429. Anything else comes back
// for the caller to judge. Without this, one flaky upstream response would
// kill the whole indexer process, and the deploy runs `envio start -r`, so a
// crash also wipes all progress.
// A 429 is retried until it clears and does not use up the attempt budget:
// the budget always comes back, and giving up on it only crashes the sync.
// Network errors and 5xx get TRANSIENT_RETRY_ATTEMPTS, backing off a bit
// more each time.
// Each attempt downloads the whole body under one REQUEST_TIMEOUT_MS
// deadline, so a hung connection throws here and gets retried instead of
// stalling the sync forever.
export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: string,
  rateLimiter?: RateLimiter,
): Promise<PostJsonResult> {
  let lastError: unknown;
  let rateLimited = 0;
  let attempt = 1;
  while (attempt <= TRANSIENT_RETRY_ATTEMPTS) {
    try {
      await rateLimiter?.acquire();
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const resBody = await res.text();
      if (res.status === 429) {
        rateLimited++;
        const delayMs = rateLimitDelayMs(res);
        rateLimiter?.pauseUntil(Date.now() + delayMs);
        await sleep(delayMs);
        continue;
      }
      if (res.status < 500) {
        return { ok: res.ok, status: res.status, body: resBody, rateLimited };
      }
      lastError = new Error(`Request to ${url} failed: ${res.status} ${resBody}`);
    } catch (err) {
      lastError =
        err instanceof DOMException && err.name === 'TimeoutError'
          ? new Error(`Request to ${url} timed out after ${REQUEST_TIMEOUT_MS}ms`, { cause: err })
          : err;
    }
    if (attempt < TRANSIENT_RETRY_ATTEMPTS) {
      await sleep(TRANSIENT_RETRY_DELAY_MS * attempt);
    }
    attempt++;
  }
  throw lastError;
}
