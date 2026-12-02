import { describe, expect, it } from 'vitest';
import * as mod from '../src/index.ts';

describe('@memfit/engine-llama', () => {
  it('loads and exports its API', () => {
    expect(Object.values(mod).some((member) => typeof member === 'function')).toBe(true);
  });
});
