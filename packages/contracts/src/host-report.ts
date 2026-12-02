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
  cores: z.strictObject({ perf: count, eff: count, gpu: count.nullable() }),
  memBytes: bytes,
  /** GPU wired-memory limit (`iogpu.wired_limit_mb`, or the OS default when unset). */
  wireLimitBytes: bytes,
  swapUsedBytes: bytes,
  /** macOS product version and build. */
  macos: z.string(),
  power: z.enum(['ac', 'battery']),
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
});
export type HostReport = z.infer<typeof hostReportSchema>;
