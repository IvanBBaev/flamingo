import { describe, expect, it } from 'vitest';
import * as mod from '../src/index.ts';

describe('@memfit/net', () => {
  it('exports the client, the call registry, the log and the errors', () => {
    for (const name of [
      'createNetClient',
      'OUTBOUND_CALLS',
      'refusalReason',
      'fileLog',
      'memoryLog',
      'defaultLogPath',
      'readCallLog',
      'forceOffline',
      'isForcedOffline',
      'NetOfflineError',
      'NetHostError',
      'NetLogError',
      'NetRequestError',
    ]) {
      expect(mod, name).toHaveProperty(name);
    }
  });
});
