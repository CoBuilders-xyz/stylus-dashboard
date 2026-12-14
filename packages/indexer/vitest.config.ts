import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['./test/setup.ts'],
    // The HyperSync limiter is module state shared by every fetcher test in a
    // file. A high cap keeps them from queueing behind each other;
    // hypersync-limiter.test.ts reloads the modules with the real default.
    env: { HYPERSYNC_CALLS_PER_MINUTE: '1000' },
  },
});
