import { availableParallelism, loadavg } from 'node:os';
import { defineConfig } from 'vitest/config';

// Many tests here start child processes and take a temporary bench lock. On a host whose
// load is above its core count one of them can need more than the default 5 s, and a test
// that timed out still holds its lock, so the tests after it in the file fail as well. On
// such a host the default timeout is wider and a failed test runs up to two more times; on
// a quiet host nothing changes: 5 s and no retry.
const loaded = (loadavg()[0] ?? 0) > availableParallelism();

export default defineConfig({
  test: {
    testTimeout: loaded ? 60_000 : 5_000,
    hookTimeout: loaded ? 60_000 : 10_000,
    retry: loaded ? 2 : 0,
  },
});
