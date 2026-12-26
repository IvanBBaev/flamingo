import { z } from 'zod';

/** v0 marker (data-contracts §1, §3.5). Owned by P0-02 during Phase 0. */
export const HOST_REPORT_CONTRACT_VERSION = 0;

export const HOST_REPORT_SCHEMA_ID = 'memfit.host-report/0';

const bytes = z.number().int().nonnegative();
const count = z.number().int().nonnegative();

/** The machine a record was measured on (data-contracts §3.5). */
export const hostReportSchema = z.strictObject({
  schema: z.literal(HOST_REPORT_SCHEMA_ID),
  /** Chip name as the OS reports it, e.g. "Apple M5". */
  chip: z.string(),
  /** Mac model identifier (`hw.model`), e.g. "Mac17,2"; `null` when unreadable. */
  model: z.string().nullable().optional(),
  cores: z.strictObject({ perf: count, eff: count, gpu: count.nullable() }),
  memBytes: bytes,
  /** GPU wired-memory limit (`iogpu.wired_limit_mb`, or the OS default when unset). */
  wireLimitBytes: bytes,
  /** Metal's `recommendedMaxWorkingSetSize`; `null` when unreadable. */
  gpuWorkingSetBytes: bytes.nullable().optional(),
  /**
   * Free, inactive, speculative and purgeable pages (`vm_stat`): what macOS can hand out without
   * swapping; `null` when unreadable.
   */
  availableBytes: bytes.nullable().optional(),
  /**
   * Running model servers from a fixed list with more than 1 GiB resident, by name and size
   * only; `null` when the process list was unreadable.
   */
  otherEngines: z
    .array(z.strictObject({ name: z.string().min(1), residentBytes: bytes }))
    .nullable()
    .optional(),
  swapUsedBytes: bytes,
  /** macOS product version and build. */
  macos: z.string(),
  power: z.enum(['ac', 'battery']),
  /** Low Power Mode, which slows the chip on mains power too; `null` when unreadable. */
  lowPowerMode: z.boolean().nullable().optional(),
  /**
   * `nominal`, `fair`, `serious` or `critical` (`NSProcessInfo.thermalState`); from the
   * fallback `pmset -g therm`: `nominal`, `warning-<level>` or `unknown`.
   */
  thermal: z.string(),
  /** Free bytes on the volume of `~/.memfit/models`. */
  diskFreeBytes: bytes,
  /** Key results are grouped by, e.g. "M5-24GB". */
  macClass: z.string(),
  engines: z.array(
    z.strictObject({
      recipeId: z.string(),
      version: z.string().nullable(),
      path: z.string().nullable(),
    }),
  ),
  tools: z.strictObject({
    footprint: z.boolean(),
    vmtouch: z.string().nullable(),
    llamaServer: z.string().nullable(),
  }),
  /** One line per value that could not be read, with the default used. */
  notes: z.array(z.string().min(1)).optional(),
});
export type HostReport = z.infer<typeof hostReportSchema>;
