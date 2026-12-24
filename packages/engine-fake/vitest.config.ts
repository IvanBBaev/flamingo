import { availableParallelism, loadavg } from 'node:os';
import { defineConfig } from 'vitest/config';

// Tests here start child processes. On a host whose load is above its core count one of
// them can need more than the default 5 s. On such a host the default timeout is wider and a
// failed test runs up to two more times; on a quiet host nothing changes: 5 s and no retry.
// The same file is in every package whose tests start processes (see packages/bench).
const loaded = (loadavg()[0] ?? 0) > availableParallelism();

export default defineConfig({
  test: {
    testTimeout: loaded ? 60_000 : 5_000,
    hookTimeout: loaded ? 60_000 : 10_000,
    retry: loaded ? 2 : 0,
  },
});
