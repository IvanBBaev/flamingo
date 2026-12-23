import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GgufError, MoreBytesNeeded, parseGgufHead, summarize } from '../src/index.ts';
import { encodeHead, syntheticMoe } from './builder.ts';

// AC 2 of W1-04: the header parser survives 10 000 arbitrary inputs. "Survives" means it
// returns a head or throws one of its two own errors; a RangeError, a TypeError, an
// out-of-memory allocation or a loop that does not end would all fail the property.
const RUNS = 10_000;
const TIMEOUT_MS = 300_000;

function parseOutcome(bytes: Uint8Array, fileBytes: number): 'head' | 'rejected' | 'more' {
  try {
    const head = parseGgufHead(bytes, fileBytes);
    // A head the parser accepted must also be safe to summarize.
    try {
      summarize(head, fileBytes);
    } catch (error) {
      if (!(error instanceof GgufError)) throw error;
    }
    return 'head';
  } catch (error) {
    if (error instanceof GgufError) return 'rejected';
    if (error instanceof MoreBytesNeeded) {
      expect(error.bytes).toBeGreaterThan(bytes.byteLength);
      expect(error.bytes).toBeLessThanOrEqual(fileBytes);
      return 'more';
    }
    throw error;
  }
}

describe('fuzzing the header parser', () => {
  it(
    `survives ${RUNS} arbitrary byte strings`,
    () => {
      fc.assert(
        fc.property(
          fc.uint8Array({ maxLength: 512 }),
          fc.nat({ max: 4096 }),
          fc.boolean(),
          (noise, extra, withMagic) => {
            const bytes = withMagic
              ? Uint8Array.from([0x47, 0x47, 0x55, 0x46, 3, 0, 0, 0, ...noise])
              : noise;
            parseOutcome(bytes, bytes.byteLength + extra);
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    `survives ${RUNS} mutations of a valid head`,
    () => {
      const { spec, dataBytes } = syntheticMoe();
      const valid = encodeHead(spec);
      const outcomes = new Set<string>();
      fc.assert(
        fc.property(
          fc.array(fc.tuple(fc.nat({ max: valid.byteLength - 1 }), fc.nat({ max: 255 })), {
            maxLength: 8,
          }),
          fc.nat({ max: valid.byteLength }),
          fc.nat({ max: dataBytes * 2 }),
          (changes, cut, data) => {
            const bytes = valid.slice(0, valid.byteLength - cut);
            for (const [at, value] of changes) {
              if (at < bytes.byteLength) bytes[at] = value;
            }
            outcomes.add(parseOutcome(bytes, bytes.byteLength + data));
          },
        ),
        { numRuns: RUNS },
      );
      // The mutations reach both sides of the parser, not only its first check.
      expect([...outcomes].sort()).toEqual(expect.arrayContaining(['head', 'rejected']));
    },
    TIMEOUT_MS,
  );

  it(
    'survives every single-byte change of a valid head',
    () => {
      const { spec, dataBytes } = syntheticMoe();
      const valid = encodeHead(spec);
      for (let at = 0; at < valid.byteLength; at += 1) {
        for (const value of [0x00, 0x01, 0x7f, 0x80, 0xff]) {
          const bytes = valid.slice();
          bytes[at] = value;
          parseOutcome(bytes, bytes.byteLength + dataBytes);
        }
      }
    },
    TIMEOUT_MS,
  );
});
