import { describe, expect, it } from 'vitest';
import {
  checkVersion,
  isVersionRange,
  parseProbedVersion,
  parseVersionRange,
  versionRangeReason,
} from '../src/index.ts';

describe('checkVersion (P0-30 AC1)', () => {
  const RANGE = '>=0.51.1 <0.52.0';

  it.each([
    ['0.51.0', 'out-of-range'],
    ['0.51.1', 'in-range'],
    ['0.51.9', 'in-range'],
    ['0.52.0', 'out-of-range'],
    ['1.0.0', 'out-of-range'],
  ] as const)('both bounds: %s against >=0.51.1 <0.52.0 is %s', (probed, answer) => {
    expect(checkVersion(probed, RANGE)).toBe(answer);
  });

  it.each([
    ['>=', '1.2.3', '1.2.3', 'in-range'],
    ['>=', '1.2.3', '1.2.2', 'out-of-range'],
    ['>', '1.2.3', '1.2.4', 'in-range'],
    ['>', '1.2.3', '1.2.3', 'out-of-range'],
    ['<=', '1.2.3', '1.2.3', 'in-range'],
    ['<=', '1.2.3', '1.3.0', 'out-of-range'],
    ['<', '1.2.3', '1.2.2', 'in-range'],
    ['<', '1.2.3', '1.2.3', 'out-of-range'],
    ['=', '1.2.3', '1.2.3', 'in-range'],
    ['=', '1.2.3', '1.2.30', 'out-of-range'],
  ] as const)('comparator %s%s with %s is %s', (op, bound, probed, answer) => {
    expect(checkVersion(probed, `${op}${bound}`)).toBe(answer);
  });

  it('compares each part as a number, not as text', () => {
    expect(checkVersion('2.10.0', '>2.9.0')).toBe('in-range');
    expect(checkVersion('10.0.0', '<9.0.0')).toBe('out-of-range');
  });

  it('leaves a description unchecked', () => {
    expect(checkVersion('7350', 'head of PR 33248 (draft, open as of 2026-12-02)')).toBe(
      'unchecked',
    );
    expect(checkVersion('1.2.3', 'fixture')).toBe('unchecked');
  });

  it('leaves a missing probe result unchecked', () => {
    expect(checkVersion(null, RANGE)).toBe('unchecked');
  });

  it.each(['7350', '1.2', '1.2.3.4', 'v1.2.3', '1.2.3-rc1', 'b7350 (abc123)', ''])(
    'leaves the probed version %j unchecked: not three numbers',
    (probed) => {
      expect(checkVersion(probed, RANGE)).toBe('unchecked');
    },
  );

  it('leaves a malformed range unchecked (the recipe check rejects it)', () => {
    expect(checkVersion('1.2.3', '>=1.2')).toBe('unchecked');
  });
});

describe('range grammar', () => {
  it('tells a range from a description by its first character', () => {
    expect(isVersionRange('>=1.0.0')).toBe(true);
    expect(isVersionRange('=1.0.0')).toBe(true);
    expect(isVersionRange(' <1.0.0')).toBe(true);
    expect(isVersionRange('master builds that have --moe-cache-mib')).toBe(false);
  });

  it('parses every comparator into bounds', () => {
    expect(parseVersionRange('>=1.0.0 <2.0.0')).toEqual({
      ok: true,
      bounds: [
        { op: '>=', version: [1, 0, 0] },
        { op: '<', version: [2, 0, 0] },
      ],
    });
    expect(parseVersionRange('>=1.0.0 <2')).toMatchObject({ ok: false });
  });

  it('parses only MAJOR.MINOR.PATCH as a probed version', () => {
    expect(parseProbedVersion('0.51.1')).toEqual([0, 51, 1]);
    expect(parseProbedVersion('0.51')).toBeNull();
  });

  it('names the version and the range in the INVALID reason', () => {
    expect(versionRangeReason('0.50.0', '>=0.51.1 <0.52.0')).toBe(
      'engine version 0.50.0 is outside the recipe range >=0.51.1 <0.52.0',
    );
  });
});
