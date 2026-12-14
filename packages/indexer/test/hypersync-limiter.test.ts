import { describe, it, expect, vi, afterEach } from 'vitest';
import { HYPERSYNC_CALLS_PER_MINUTE, RATE_LIMIT_WINDOW_MS } from '../src/config';
import { fetchHypersyncCreations } from '../src/effects/creations';

// Its own file on purpose: the HyperSync limiter is module state, so it starts
// empty here and no other test's requests count against its window.

// The preload pass fires every window of a batch at once (full_batch_size).
const BURST = 250;

// Returns the most requests seen inside any RATE_LIMIT_WINDOW_MS span.
function maxPerWindow(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  let max = 0;
  let start = 0;
  for (let end = 0; end < sorted.length; end++) {
    while (sorted[end] - sorted[start] >= RATE_LIMIT_WINDOW_MS) start++;
    max = Math.max(max, end - start + 1);
  }
  return max;
}

describe('HyperSync rate limiter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('keeps a preload burst, its pagination and its 429 retries under the cap', async () => {
    vi.stubEnv('ENVIO_API_TOKEN', 'test-token');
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

    const settled = Promise.allSettled(
      Array.from({ length: BURST }, (_, i) =>
        fetchHypersyncCreations({ chainId: 42161, fromBlock: i * 10, toBlock: i * 10 + 1 }),
      ),
    );

    // Within the first minute only the capped number of requests go out.
    await vi.advanceTimersByTimeAsync(RATE_LIMIT_WINDOW_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(HYPERSYNC_CALLS_PER_MINUTE);

    // Run the whole burst to completion.
    const minutesNeeded = Math.ceil((BURST * 2 * 1.3) / HYPERSYNC_CALLS_PER_MINUTE) + 5;
    await vi.advanceTimersByTimeAsync(minutesNeeded * RATE_LIMIT_WINDOW_MS);
    const results = await settled;

    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    // Every page of every window was fetched, plus the throttled retries.
    expect(fetchMock.mock.calls.length).toBeGreaterThan(BURST * 2);
    expect(maxPerWindow(callTimes)).toBeLessThanOrEqual(HYPERSYNC_CALLS_PER_MINUTE);
  });
});
