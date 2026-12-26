import { describe, expect, it } from 'vitest';
import { benchRecordSchema, requestEvidenceSchema } from '../src/index.ts';

describe('workload parts of a bench record', () => {
  it('keeps `requests` optional, so earlier records still validate', () => {
    const { requests } = benchRecordSchema.shape;
    expect(requests.safeParse(undefined).success).toBe(true);
    expect(requests.safeParse({}).success).toBe(true);
  });

  it('rejects a field `requests` does not have', () => {
    expect(requestEvidenceSchema.safeParse({ cachedTokens: 1 }).success).toBe(false);
  });
});
