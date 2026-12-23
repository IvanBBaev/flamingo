import type { VersionCheck } from '@memfit/contracts';

/** Comparators a `versions` range may use (data-contracts §3.2, P0-30). */
export const COMPARATORS = ['>=', '<=', '>', '<', '='] as const;
export type Comparator = (typeof COMPARATORS)[number];

/** `MAJOR.MINOR.PATCH` as three non-negative integers. */
export type Version = readonly [number, number, number];

export type Bound = { readonly op: Comparator; readonly version: Version };

const BOUND = /^(>=|<=|>|<|=)(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PROBED = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * A `versions` value is a range when it starts with a comparator character (leading blanks
 * ignored, so a mistyped range is never mistaken for a description); anything else is a
 * description.
 */
export function isVersionRange(versions: string): boolean {
  return /^\s*[<>=]/.test(versions);
}

/**
 * Parses a range: comparators separated by single spaces, no leading or trailing blanks.
 * Returns the bounds, or the reason the text is not a valid range.
 */
export function parseVersionRange(
  versions: string,
): { ok: true; bounds: Bound[] } | { ok: false; error: string } {
  const bounds: Bound[] = [];
  for (const part of versions.split(' ')) {
    const match = BOUND.exec(part);
    if (!match) {
      return {
        ok: false,
        error: `"${versions}" is not a version range: "${part}" is not a comparator (${COMPARATORS.join(', ')}) followed by MAJOR.MINOR.PATCH`,
      };
    }
    const [, op, major, minor, patch] = match;
    bounds.push({ op: op as Comparator, version: [Number(major), Number(minor), Number(patch)] });
  }
  return { ok: true, bounds };
}

/** A probed version as three numbers, or null if it is not `MAJOR.MINOR.PATCH`. */
export function parseProbedVersion(text: string): Version | null {
  const match = PROBED.exec(text);
  if (!match) return null;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as const;
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

function holds(version: Version, { op, version: bound }: Bound): boolean {
  const order = compare(version, bound);
  switch (op) {
    case '>=':
      return order >= 0;
    case '>':
      return order > 0;
    case '<=':
      return order <= 0;
    case '<':
      return order < 0;
    case '=':
      return order === 0;
  }
}

/**
 * Compares a probed engine version with a recipe's `versions`. A description, a missing
 * probe result, a version that is not `MAJOR.MINOR.PATCH` and a range that does not parse
 * (the recipe check rejects those) give `unchecked`.
 */
export function checkVersion(probed: string | null, versions: string): VersionCheck {
  if (probed === null || !isVersionRange(versions)) return 'unchecked';
  const version = parseProbedVersion(probed);
  const range = parseVersionRange(versions);
  if (version === null || !range.ok) return 'unchecked';
  return range.bounds.every((bound) => holds(version, bound)) ? 'in-range' : 'out-of-range';
}

/** The INVALID reason for an `out-of-range` answer; it names the version and the range. */
export function versionRangeReason(probed: string, versions: string): string {
  return `engine version ${probed} is outside the recipe range ${versions}`;
}
