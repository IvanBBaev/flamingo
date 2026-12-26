// What a hold saw between the placement and the release of the ballast.
import { probeMemory, type ProbeMemoryOptions } from '@memfit/host-probe';

export type Pressure = 'normal' | 'warn' | 'critical';

/** Swap and pressure at one moment; `null` where the Mac did not answer. */
export type HoldMemory = {
  readonly swapUsedBytes: number | null;
  readonly pressure: Pressure | null;
};

export type HoldReport = {
  readonly heldMs: number;
  readonly swapStartBytes: number | null;
  readonly swapEndBytes: number | null;
  /** The worst level of all samples; `null` when none was readable. */
  readonly worstPressure: Pressure | null;
  /** `unconfirmed`: every check passed, but the last one could not read the wired memory. */
  readonly ballast: 'wired' | 'unconfirmed' | 'lost';
};

/**
 * One sample of the `host-probe` memory probe. The probe replaces an unreadable value with a
 * default and a warning; a report must not show that default as a measurement.
 */
export async function sampleHoldMemory(
  tools: NonNullable<ProbeMemoryOptions['tools']> = {},
): Promise<HoldMemory> {
  const unread: string[] = [];
  const sample = await probeMemory({ tools, onWarning: (message) => void unread.push(message) });
  const missing = (value: string): boolean => unread.some((message) => message.includes(value));
  return {
    swapUsedBytes: missing('vm.swapusage') ? null : sample.swapUsedBytes,
    pressure: missing('memory pressure') ? null : sample.pressure,
  };
}

const LEVELS: readonly (Pressure | null)[] = [null, 'normal', 'warn', 'critical'];

export function worsePressure(a: Pressure | null, b: Pressure | null): Pressure | null {
  return LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b;
}
