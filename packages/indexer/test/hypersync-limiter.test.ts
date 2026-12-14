import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

// Its own file on purpose: the HyperSync limiter is module state, so it starts
// empty here and no other test's requests count against its window. The
// modules are loaded after clearing the test-wide cap override, so this runs
// against the production default.

// A preload batch fires every window of the batch at once.
const BURST = 60;

const loadModules = async () => {
  vi.resetModules();
  vi.stubEnv('HYPERSYNC_CALLS_PER_MINUTE', '');
  const config = await import('../src/config');
  const creations = await import('../src/effects/creations');
  return { ...config, ...creations };
};

// Returns the most requests seen inside any windowMs span.
function maxPerWindow(times: number[], windowMs: number): number {
  const sorted = [...times].sort((a, b) => a - b);
  let max = 0;
  let start = 0;
  for (let end = 0; end < sorted.length; end++) {
    while (sorted[end] - sorted[start] >= windowMs) start++;
    max = Math.max(max, end - start + 1);
  }
  return max;
}

describe('HyperSync rate limiter', () => {
  beforeEach(() => {
    vi.stubEnv('ENVIO_API_TOKEN', 'test-token');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps a preload burst, its pagination and its 429 retries under the cap', async () => {
    const {
      DEFAULT_HYPERSYNC_CALLS_PER_MINUTE,
      HYPERSYNC_CALLS_PER_MINUTE,
      RATE_LIMIT_WINDOW_MS,
      fetchHypersyncCreations,
    } = await loadModules();
    expect(HYPERSYNC_CALLS_PER_MINUTE).toBe(DEFAULT_HYPERSYNC_CALLS_PER_MINUTE);
    vi.useFakeTimers();

    const callTimes: number[] = [];
    let calls = 0;
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      callTimes.push(Date.now());
      calls++;
      // Every 7th request is throttled with no reset header, the case that
      // falls back to waiting a whole window.
      if (calls % 7 === 0) {
        return new Response('', { status: 429 });
      }
      const { from_block: from, to_block: to } = JSON.parse(String(init.body));
      // Two pages per window, so pagination goes through the limiter too.
      const nextBlock = to - from > 1 ? from + 1 : to;
      return new Response(JSON.stringify({ data: [], next_block: nextBlock, archive_height: to }), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const stats = Array.from({ length: BURST }, () => ({ pages: 0, rateLimited: 0 }));
    const settled = Promise.allSettled(
      stats.map((windowStats, i) =>
        fetchHypersyncCreations(
          { chainId: 42161, fromBlock: i * 10, toBlock: i * 10 + 1 },
          windowStats,
        ),
      ),
    );

    // Within the first minute only the capped number of requests go out.
    await vi.advanceTimersByTimeAsync(RATE_LIMIT_WINDOW_MS - 1);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(HYPERSYNC_CALLS_PER_MINUTE);

    // Run the whole burst to completion. Each 429 also pauses everyone for a
    // window, so allow for that on top of the plain request count.
    const minutesNeeded = Math.ceil((BURST * 2 * 1.3) / HYPERSYNC_CALLS_PER_MINUTE) * 3 + 5;
    await vi.advanceTimersByTimeAsync(minutesNeeded * RATE_LIMIT_WINDOW_MS);
    const results = await settled;

    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    expect(maxPerWindow(callTimes, RATE_LIMIT_WINDOW_MS)).toBeLessThanOrEqual(
      HYPERSYNC_CALLS_PER_MINUTE,
    );
    // The per-window stats add up to what went over the wire.
    const pages = stats.reduce((n, s) => n + s.pages, 0);
    const throttled = stats.reduce((n, s) => n + s.rateLimited, 0);
    expect(pages).toBe(BURST * 2);
    expect(pages + throttled).toBe(fetchMock.mock.calls.length);
  });
});
