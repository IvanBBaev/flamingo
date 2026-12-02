import { createHash } from 'node:crypto';

/**
 * Canonical JSON and record hashing (data-contracts §4). This file is the only
 * implementation; every package that hashes a document calls it.
 *
 * Canonical form: object keys sorted by UTF-16 code unit order, no insignificant
 * whitespace, numbers as JavaScript prints them, strings escaped as JSON.stringify does,
 * UTF-8 when hashed. Object properties whose value is `undefined` are omitted (as in
 * JSON). Anything that has no unambiguous JSON form throws a TypeError: non-finite
 * numbers, bigint, functions, symbols, `undefined` inside arrays, non-plain objects
 * (Date, Map, class instances) and cycles.
 */

export type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue | undefined };

/** Fields never covered by a record's `id`. */
export const ID_EXCLUDED_FIELDS = ['id', 'hash'] as const;

/** Fields never covered by a record's `hash`. */
export const HASH_EXCLUDED_FIELDS = ['hash'] as const;

export function canonicalize(value: unknown): string {
  return write(value, new Set(), '$');
}

function write(value: unknown, stack: Set<object>, path: string): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`${path}: non-finite number ${value}`);
      return JSON.stringify(value);
    case 'string':
      return JSON.stringify(value);
    case 'object':
      break;
    default:
      throw new TypeError(`${path}: ${typeof value} has no canonical JSON form`);
  }

  const obj = value as object;
  if (stack.has(obj)) throw new TypeError(`${path}: cycle`);
  stack.add(obj);
  try {
    if (Array.isArray(obj)) {
      const items = obj.map((item: unknown, i) => {
        if (item === undefined) throw new TypeError(`${path}[${i}]: undefined in array`);
        return write(item, stack, `${path}[${i}]`);
      });
      return `[${items.join(',')}]`;
    }
    const proto = Object.getPrototypeOf(obj) as unknown;
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(`${path}: only plain objects have a canonical JSON form`);
    }
    const record = obj as Record<string, unknown>;
    const members: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const member = record[key];
      if (member === undefined) continue;
      members.push(`${JSON.stringify(key)}:${write(member, stack, `${path}.${key}`)}`);
    }
    return `{${members.join(',')}}`;
  } finally {
    stack.delete(obj);
  }
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** sha256 of the canonical JSON of `value`. */
export function canonicalSha256(value: unknown): string {
  return sha256Hex(canonicalize(value));
}

type PlainRecord = Readonly<Record<string, unknown>>;

/**
 * Copies `record` without `fields`. `Object.fromEntries` defines every key as an own data
 * property; an assignment would treat a key named `__proto__` as the prototype setter and
 * either lose the member or leave a non-plain object.
 */
function omit(record: PlainRecord, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !fields.includes(key)));
}

export type RecordIdOptions = {
  /** Extra top-level fields left out of the id (for example a timestamp), never of the hash. */
  readonly omit?: readonly string[];
};

/** `id` = sha256 of the canonical record without `id`, `hash` and `options.omit`. */
export function recordId(record: PlainRecord, options: RecordIdOptions = {}): string {
  return canonicalSha256(omit(record, [...ID_EXCLUDED_FIELDS, ...(options.omit ?? [])]));
}

/** `hash` = sha256 of the canonical record without `hash` (it covers `id`). */
export function recordHash(record: PlainRecord): string {
  return canonicalSha256(omit(record, HASH_EXCLUDED_FIELDS));
}

/** Returns a copy of `record` with a fresh `id` and `hash`. */
export function sealRecord<T extends PlainRecord>(
  record: T,
  options: RecordIdOptions = {},
): T & { id: string; hash: string } {
  const id = recordId(record, options);
  const withId = { ...omit(record, ID_EXCLUDED_FIELDS), id } as T & { id: string };
  return { ...withId, hash: recordHash(withId) };
}

export type SealCheck = { readonly idOk: boolean; readonly hashOk: boolean };

/** Recomputes `id` and `hash` of a sealed record (used by the results checker). */
export function verifySeal(record: PlainRecord, options: RecordIdOptions = {}): SealCheck {
  return {
    idOk: record['id'] === recordId(record, options),
    hashOk: record['hash'] === recordHash(record),
  };
}
