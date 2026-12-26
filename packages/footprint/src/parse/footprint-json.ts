import { z } from 'zod';

/** One `footprint` snapshot: wall-clock time, `phys_footprint` and its lifetime peak per PID. */
export type FootprintTick = {
  /** Unix epoch milliseconds. */
  readonly wallMs: number;
  readonly byPid: ReadonlyMap<number, number>;
  /** `phys_footprint_peak`; a PID whose output has no peak is not in the map. */
  readonly peakByPid: ReadonlyMap<number, number>;
};

/** Seconds between the Unix epoch and the Core Foundation epoch (2001-01-01T00:00:00Z). */
const CF_EPOCH_OFFSET_S = 978_307_200;

const processSchema = z.looseObject({
  pid: z.number().int(),
  footprint: z.number().optional(),
  auxiliary: z
    .looseObject({
      phys_footprint: z.number().optional(),
      phys_footprint_peak: z.number().optional(),
    })
    .optional(),
});

const snapshotSchema = z.looseObject({
  start_time: z
    .looseObject({ wall_time_s: z.number().optional(), date: z.string().optional() })
    .optional(),
  processes: z.array(z.unknown()).optional(),
});

const documentSchema = z.looseObject({ samples: z.array(z.unknown()).optional() });

/**
 * Parses `footprint -j` output: either one snapshot (`processes` at the top level) or a
 * `--sample` run (`samples[]`). Returns `null` when the text is not footprint JSON. A process
 * without `auxiliary.phys_footprint` falls back to its `footprint` total; one with neither is
 * skipped.
 */
export function parseFootprintJson(text: string): FootprintTick[] | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const doc = documentSchema.safeParse(json);
  if (!doc.success) return null;
  const snapshots = doc.data.samples ?? [json];
  const ticks: FootprintTick[] = [];
  for (const raw of snapshots) {
    const snapshot = snapshotSchema.safeParse(raw);
    if (!snapshot.success || snapshot.data.processes === undefined) continue;
    const wallMs = wallMsOf(snapshot.data.start_time);
    if (wallMs === null) continue;
    const byPid = new Map<number, number>();
    const peakByPid = new Map<number, number>();
    for (const rawProcess of snapshot.data.processes) {
      const proc = processSchema.safeParse(rawProcess);
      if (!proc.success) continue;
      const bytes = proc.data.auxiliary?.phys_footprint ?? proc.data.footprint;
      if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) continue;
      byPid.set(proc.data.pid, Math.round(bytes));
      const peak = proc.data.auxiliary?.phys_footprint_peak;
      if (peak !== undefined && Number.isFinite(peak) && peak >= 0)
        peakByPid.set(proc.data.pid, Math.round(peak));
    }
    ticks.push({ wallMs, byPid, peakByPid });
  }
  return ticks;
}

function wallMsOf(start: { wall_time_s?: number; date?: string } | undefined): number | null {
  if (start?.wall_time_s !== undefined) return (start.wall_time_s + CF_EPOCH_OFFSET_S) * 1000;
  if (start?.date !== undefined) {
    const ms = Date.parse(start.date);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

/** Summed footprint of `pids` in one tick; PIDs that have exited count as zero. */
export function treeFootprint(tick: FootprintTick, pids: readonly number[]): number {
  let sum = 0;
  for (const pid of pids) sum += tick.byPid.get(pid) ?? 0;
  return sum;
}
