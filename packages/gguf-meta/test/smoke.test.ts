import { describe, expect, it } from 'vitest';
import * as mod from '../src/index.ts';

describe('@memfit/gguf-meta', () => {
  it('exports the reader, the parser, the estimate and its error', () => {
    for (const name of [
      'readGgufSummary',
      'readGgufHead',
      'parseGgufHead',
      'summarize',
      'memoryBreakdown',
      'GgufError',
      'DEFAULT_LIMITS',
      'ESTIMATE_RULE',
    ]) {
      expect(mod, name).toHaveProperty(name);
    }
  });
});
