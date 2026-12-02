/** Pure parsers for the hardware probe's tool output. */

const SIZE_UNITS: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };
const GIB = 1024 ** 3;

/** `sysctl a b c` output (`name: value` lines) as a map; unknown names are simply absent. */
export function parseSysctlValues(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^([\w.]+):\s*(.*?)\s*$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) values.set(match[1], match[2]);
  }
  return values;
}

/** A non-negative integer from a sysctl value, or `null`. */
export function sysctlInt(values: ReadonlyMap<string, string>, name: string): number | null {
  const raw = values.get(name);
  if (raw === undefined || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

/** Used swap in bytes from a `vm.swapusage` value; `null` if absent. */
export function parseSwapUsed(text: string): number | null {
  const match = /used\s*=\s*(\d+(?:\.\d+)?)([BKMG])/.exec(text);
  if (match === null) return null;
  return Math.round(Number(match[1]) * (SIZE_UNITS[match[2] ?? 'B'] ?? 1));
}

/** `sw_vers` → "27.0.1 (26A434)"; `null` without a product version. */
export function parseSwVers(text: string): string | null {
  const version = /ProductVersion:\s*(\S+)/.exec(text)?.[1];
  if (version === undefined) return null;
  const build = /BuildVersion:\s*(\S+)/.exec(text)?.[1];
  return build === undefined ? version : `${version} (${build})`;
}

/** `pmset -g batt` → the power source; `null` when the output names neither. */
export function parsePmsetBatt(text: string): 'ac' | 'battery' | null {
  const source = /drawing from '([^']+)'/.exec(text)?.[1];
  if (source === undefined) return null;
  if (/AC Power/i.test(source)) return 'ac';
  if (/Battery/i.test(source)) return 'battery';
  return null;
}

/**
 * `pmset -g therm` → `nominal` when no thermal warning was recorded, `warning-<level>` when a
 * level is printed, otherwise `unknown`.
 */
export function parsePmsetTherm(text: string): string {
  if (/No thermal warning level has been recorded/i.test(text)) return 'nominal';
  const level = /thermal warning level\D*(\d+)/i.exec(text)?.[1];
  return level === undefined ? 'unknown' : `warning-${level}`;
}

/** The Apple GPU entry of `ioreg -rc AGXAccelerator -d 1`: Metal device model and core count. */
export function parseIoregGpu(text: string): { model: string | null; gpuCores: number | null } {
  const model = /"model"\s*=\s*"([^"]*)"/.exec(text)?.[1] ?? null;
  const cores = /"gpu-core-count"\s*=\s*(\d+)/.exec(text)?.[1];
  return { model, gpuCores: cores === undefined ? null : Number(cores) };
}

/**
 * The results grouping key, e.g. "Apple M5" with 24 GiB → "M5-24GB" and "Apple M4 Pro" with
 * 48 GiB → "M4-Pro-48GB" (data-contracts §3.5).
 */
export function macClass(chip: string, memBytes: number): string {
  const name = chip
    .replace(/^Apple\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join('-');
  return `${name || 'unknown'}-${Math.round(memBytes / GIB)}GB`;
}

/**
 * GPU wired-memory limit when `iogpu.wired_limit_mb` is 0 (unset). The kernel's default is
 * not exposed; this uses the widely reported default of ⅔ of RAM up to 36 GiB and ¾ above.
 * An estimate, not a reading.
 */
export function defaultWireLimitBytes(memBytes: number): number {
  return Math.floor(memBytes <= 36 * GIB ? (memBytes * 2) / 3 : (memBytes * 3) / 4);
}
