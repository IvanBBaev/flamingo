// Pure sizing of the `--enforced N` ballast (ADR 0002 §4). All quantities are bytes.

export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;

/**
 * The cap of `--enforced <GB>` in bytes. 1 GB = 1024 MiB, rounded to whole MiB exactly like
 * the runner's `capMib`, so the recipe's `${capMib}` and this cap agree.
 */
export function capBytesOf(enforcedGb: number): number {
  if (!Number.isFinite(enforcedGb) || enforcedGb <= 0) {
    throw new RangeError(`enforced cap must be a positive number of GB, got ${enforcedGb}`);
  }
  return Math.round(enforcedGb * 1024) * MIB;
}

/**
 * Size of the wired ballast in bytes: physical RAM minus the cap minus the measured baseline
 * (memory already in use before the engine starts), floored to whole MiB and never below 0.
 * 0 means less than the cap is free already, so no ballast is needed.
 *
 * @param memBytes physical RAM in bytes (`hw.memsize`)
 * @param capBytes the requested cap in bytes (see `capBytesOf`)
 * @param baselineBytes memory in use before the engine starts, in bytes (`parseMemorySnapshot`)
 */
export function ballastBytes(memBytes: number, capBytes: number, baselineBytes: number): number {
  for (const [name, value] of [
    ['memBytes', memBytes],
    ['capBytes', capBytes],
    ['baselineBytes', baselineBytes],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} must be a finite number of bytes >= 0, got ${value}`);
    }
  }
  const raw = memBytes - capBytes - baselineBytes;
  return raw <= 0 ? 0 : Math.floor(raw / MIB) * MIB;
}

/** What `vm_stat` says about memory in use, in bytes. */
export type MemorySnapshot = {
  readonly pageSize: number;
  /** "Pages wired down" × page size. */
  readonly wiredBytes: number;
  /**
   * Memory in use that a ballast must not count as free: app memory (anonymous minus
   * purgeable pages) + wired + compressor-occupied pages, i.e. Activity Monitor's
   * "Memory Used". The file cache is excluded: it is reclaimable.
   */
  readonly baselineBytes: number;
};

function pages(text: string, label: string): number | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped}:\\s*(\\d+)\\.?\\s*$`, 'm').exec(text);
  return match === null ? null : Number(match[1]);
}

/**
 * Parses `vm_stat`. Needs the page size, wired and compressor lines and either "Anonymous
 * pages" (macOS 13+) or, on older systems, "Pages active" as the app-memory estimate.
 * Returns `null` when a required line is missing.
 */
export function parseMemorySnapshot(text: string): MemorySnapshot | null {
  const size = /page size of (\d+) bytes/.exec(text);
  const wired = pages(text, 'Pages wired down');
  const compressor = pages(text, 'Pages occupied by compressor');
  const anonymous = pages(text, 'Anonymous pages') ?? pages(text, 'Pages active');
  if (size === null || wired === null || compressor === null || anonymous === null) return null;
  const pageSize = Number(size[1]);
  const purgeable = pages(text, 'Pages purgeable') ?? 0;
  const app = Math.max(0, anonymous - purgeable);
  return {
    pageSize,
    wiredBytes: wired * pageSize,
    baselineBytes: (app + wired + compressor) * pageSize,
  };
}
