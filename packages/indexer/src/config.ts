export const ARBITRUM_ONE_CHAIN_ID = 42161;
export const STYLUS_DEPLOYER_ADDRESS = '0xcecba2f1dc234f70dd89f2041029807f8d03a990';
export const STYLUS_CODE_PREFIX = '0xeff000';

export const DEPLOYER_STYLUS = 'stylus';
export const DEPLOYER_EVM = 'evm';
export const DEPLOYER_BOTH = 'both';

export const HISTORICAL_WINDOW = 10_000;
export const REALTIME_WINDOW = 300;
// Must stay aligned with the mainnet start_block: (HISTORICAL_END_BLOCK - start_block) % HISTORICAL_WINDOW === 0
// Bump this close to the head before a full sync: past it, every 300 blocks
// cost at least one request, so a stale value adds days of backfill.
export const HISTORICAL_END_BLOCK = 533_000_000;

export const DEFAULT_DEVNODE_RPC_URL = 'http://localhost:8547';
export const hypersyncTracesUrl = (chainId: number) =>
  `https://${chainId}-traces.hypersync.xyz/query`;

export const LAG_RETRY_ATTEMPTS = 10;
export const LAG_RETRY_DELAY_MS = 5_000;
export const TRANSIENT_RETRY_ATTEMPTS = 8;
export const TRANSIENT_RETRY_DELAY_MS = 2_000;
export const RATE_LIMIT_JITTER_MS = 1_000;
// HyperSync meters requests over a 60-second window.
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 30_000;

// The metered token answers with x-ratelimit-limit "15000;w=60" and
// x-ratelimit-cost 1000: 15 requests a minute, shared with envio's own event
// sync. 13 leaves room for that sync. Set HYPERSYNC_CALLS_PER_MINUTE to match
// a bigger token tier.
export const DEFAULT_HYPERSYNC_CALLS_PER_MINUTE = 13;

export function hypersyncCallsPerMinute(raw = process.env.HYPERSYNC_CALLS_PER_MINUTE): number {
  const value = Number(raw);
  return raw !== undefined && raw !== '' && Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_HYPERSYNC_CALLS_PER_MINUTE;
}

export const HYPERSYNC_CALLS_PER_MINUTE = hypersyncCallsPerMinute();
