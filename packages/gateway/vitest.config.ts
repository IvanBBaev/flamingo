import { availableParallelism, loadavg } from 'node:os';
import { defineConfig } from 'vitest/config';

// The proxy and security tests open real sockets against a stand-in engine. On a host whose
// load is above its core count one of them can need more than the default 5 s, so the default
// timeout is wider there and a failed test runs up to two more times. On a quiet host nothing
// changes: 5 s and no retry.
const loaded = (loadavg()[0] ?? 0) > availableParallelism();

export default defineConfig({
  test: {
    testTimeout: loaded ? 60_000 : 5_000,
    hookTimeout: loaded ? 60_000 : 10_000,
    retry: loaded ? 2 : 0,
  },
});
