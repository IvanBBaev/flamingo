import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canonicalize,
  canonicalSha256,
  recordHash,
  recordId,
  sealRecord,
  sha256Hex,
  verifySeal,
} from '../src/canonical.ts';

describe('canonicalize', () => {
  it('sorts keys at every depth and drops whitespace', () => {
    expect(canonicalize({ b: 1, a: { d: [3, { z: 0, y: 1 }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[3,{"y":1,"z":0}]},"b":1}',
    );
  });

  it('orders keys by UTF-16 code unit', () => {
    expect(canonicalize({ b: 0, B: 0, a: 0, é: 0, '10': 0, '9': 0 })).toBe(
      '{"10":0,"9":0,"B":0,"a":0,"b":0,"é":0}',
    );
  });

  it('prints numbers and strings as JSON does', () => {
    expect(canonicalize([1, 1.5, -0, 1e21, 'a"\n', true, false, null])).toBe(
      '[1,1.5,0,1e+21,"a\\"\\n",true,false,null]',
    );
  });

  it('skips undefined properties', () => {
    expect(canonicalize({ a: undefined, b: 1 })).toBe('{"b":1}');
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['bigint', 1n],
    ['function', () => 0],
    ['symbol', Symbol('s')],
    ['undefined in array', [undefined]],
    ['Date', new Date(0)],
    ['Map', new Map()],
    ['top-level undefined', undefined],
  ])('rejects %s', (_name, value) => {
    expect(() => canonicalize(value)).toThrow(TypeError);
  });

  it('rejects cycles but accepts shared references', () => {
    const shared = { x: 1 };
    expect(canonicalize({ a: shared, b: shared })).toBe('{"a":{"x":1},"b":{"x":1}}');
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(() => canonicalize(cyclic)).toThrow(/cycle/);
  });

  it('round-trips through JSON.parse', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const text = canonicalize(value);
        expect(canonicalize(JSON.parse(text))).toBe(text);
      }),
    );
  });
});

describe('hashing', () => {
  it('hashes UTF-8 with sha256', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(canonicalSha256({})).toBe(sha256Hex('{}'));
  });

  it('gives reordered keys the same id', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (record) => {
        const reversed = Object.fromEntries(Object.entries(record).reverse());
        expect(recordId(reversed)).toBe(recordId(record));
        expect(recordHash(reversed)).toBe(recordHash(record));
      }),
    );
    expect(recordId({ a: 1, b: { c: 2, d: 3 } })).toBe(recordId({ b: { d: 3, c: 2 }, a: 1 }));
  });

  it('treats a key named __proto__ as an ordinary member', () => {
    // Regression: fast-check seed -1295985778 found `{"__proto__":{}}`.
    const withObject: Record<string, unknown> = JSON.parse('{"a":1,"__proto__":{"x":1}}');
    const withNumber: Record<string, unknown> = JSON.parse('{"a":1,"__proto__":5}');
    expect(recordId(withObject)).toBe(sha256Hex('{"__proto__":{"x":1},"a":1}'));
    expect(recordId(withNumber)).toBe(sha256Hex('{"__proto__":5,"a":1}'));
    expect(recordId(withNumber)).not.toBe(recordId({ a: 1 }));
    expect(recordHash(withObject)).toBe(sha256Hex('{"__proto__":{"x":1},"a":1}'));

    const sealed = sealRecord(withObject);
    expect(Object.getPrototypeOf(sealed)).toBe(Object.prototype);
    expect(Object.keys(sealed).sort()).toEqual(['__proto__', 'a', 'hash', 'id']);
    expect(verifySeal(sealed)).toEqual({ idOk: true, hashOk: true });
  });

  it('leaves id, hash and omitted fields out of the id', () => {
    const base = { model: 'm', tokens: 10 };
    expect(recordId({ ...base, id: 'x', hash: 'y' })).toBe(recordId(base));
    expect(recordId({ ...base, at: 1 }, { omit: ['at'] })).toBe(
      recordId({ ...base, at: 2 }, { omit: ['at'] }),
    );
    expect(recordId({ ...base, tokens: 11 })).not.toBe(recordId(base));
  });

  it('seals and verifies a record', () => {
    const sealed = sealRecord({ model: 'm', at: '2026-11-29' }, { omit: ['at'] });
    expect(verifySeal(sealed, { omit: ['at'] })).toEqual({ idOk: true, hashOk: true });
    expect(sealed.hash).toBe(recordHash(sealed));
    expect(verifySeal({ ...sealed, model: 'n' }, { omit: ['at'] })).toEqual({
      idOk: false,
      hashOk: false,
    });
    expect(verifySeal({ ...sealed, at: 'later' }, { omit: ['at'] })).toEqual({
      idOk: true,
      hashOk: false,
    });
  });
});
