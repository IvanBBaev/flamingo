import { describe, expect, it } from 'vitest';
import * as contracts from '../src/index.ts';

// These assertions hold for every later version of a contract, so the story that fills in a
// contract file never has to touch this test.
describe('contracts index', () => {
  it('re-exports a version marker for every contract file', () => {
    const markers = Object.entries(contracts).filter(([name]) =>
      name.endsWith('_CONTRACT_VERSION'),
    );
    expect(markers).toHaveLength(15);
    for (const [name, version] of markers) {
      expect(Number.isInteger(version) && (version as number) >= 0, name).toBe(true);
    }
  });

  it('names every persisted document memfit.<kind>/<version>', () => {
    const ids = Object.entries(contracts).filter(([name]) => name.endsWith('_SCHEMA_ID'));
    expect(ids.length).toBeGreaterThanOrEqual(8);
    for (const [name, id] of ids) expect(id, name).toMatch(/^memfit\.[a-z-]+\/\d+$/);
    expect(new Set(ids.map(([, id]) => id)).size).toBe(ids.length);
  });

  it('throws NotImplementedError from notImplemented', () => {
    expect(() => contracts.notImplemented('x')).toThrow(contracts.NotImplementedError);
  });
});
