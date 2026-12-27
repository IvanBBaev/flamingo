import { expect, it, vi } from 'vitest';
import {
  NetOfflineError,
  createNetClient,
  forceOffline,
  isForcedOffline,
  memoryLog,
} from '../src/index.ts';

// One test: the switch has no way back, so it would leak into any test after it.
it('forceOffline refuses the next hop of every client, old or new', async () => {
  const log = memoryLog();
  const calls = [{ purpose: 'test-fixture', command: 'test', hosts: ['fixture.invalid'] }];
  // The switch goes on while the first response is on its way: its redirect is not followed.
  const fetchStub = vi.fn<typeof fetch>(() => {
    forceOffline();
    return Promise.resolve(new Response(null, { status: 302, headers: { location: '/next' } }));
  });
  const create = () => createNetClient({ offline: false, calls, log, fetch: fetchStub });
  const get = { url: 'https://fixture.invalid/file.bin', purpose: 'test-fixture' };
  const before = create();

  expect(isForcedOffline()).toBe(false);
  await expect(before.request(get)).rejects.toBeInstanceOf(NetOfflineError);
  expect(isForcedOffline()).toBe(true);
  await expect(before.request(get)).rejects.toBeInstanceOf(NetOfflineError);
  await expect(create().request(get)).rejects.toThrow(
    'offline (--offline): refused GET https://fixture.invalid/file.bin (test-fixture)',
  );
  expect(fetchStub).toHaveBeenCalledTimes(1);
  expect(log.calls.map((call) => [call.outcome, call.path])).toEqual([
    ['response', '/file.bin'],
    ['refused-offline', '/next'],
    ['refused-offline', '/file.bin'],
    ['refused-offline', '/file.bin'],
  ]);
});
