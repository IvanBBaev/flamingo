import { z } from 'zod';

/** v0 marker (data-contracts §1, §3.4). Owned by P0-06 during Phase 0. */
export const CACHE_STATE_CONTRACT_VERSION = 0;

const bytes = z.number().int().nonnegative();

/** Page-cache state of the model file at engine launch (mvp-features F04, data-contracts §3.4). */
export const cacheStateSchema = z.strictObject({
  /**
   * `cold`: evicted and verified ≈ 0 % resident. `warm`: whatever the page cache holds, or a
   * requested state that could not be established. `uncached`: no cache preparation at all.
   * `reference`: fully resident, verified.
   */
  state: z.enum(['cold', 'warm', 'uncached', 'reference']),
  /** Resident share of the model file in percent right before launch; `null` when unknown. */
  residencyBeforePct: z.number().min(0).max(100).nullable(),
  /** How the eviction was done. memfit never runs `purge` itself; the user may. */
  method: z.enum(['vmtouch-e', 'purge', 'none']),
});
export type CacheState = z.infer<typeof cacheStateSchema>;

/** What can wire the ballast, in the order of preference (ADR 0002 §4). */
export const ballastStarterSchema = z.enum(['llama-server --mlock', 'vmtouch -l']);
export type BallastStarter = z.infer<typeof ballastStarterSchema>;

/** Memory enforcement of `--enforced N` (ADR 0002 §4, data-contracts §3.4). */
export const enforcementReportSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('enforced'),
    /** The requested cap N in bytes (1 GB = 1024 MiB). */
    capBytes: bytes,
    /** Wired ballast in bytes: RAM − cap − measured baseline. */
    ballastBytes: bytes,
    /** The ballast was seen as wired and not swapped. */
    wiredVerified: z.boolean(),
    /** Memory in use before the ballast (wired, anonymous, compressed), measured. */
    baselineBytes: bytes.optional(),
    /** What wired the ballast; absent when no ballast was needed. */
    starter: ballastStarterSchema.optional(),
    /** `vm.user_wire_limit`; absent when it was unreadable or no ballast was needed. */
    userWireLimitBytes: bytes.optional(),
  }),
  z.strictObject({
    mode: z.literal('unenforced'),
    /** Free memory in bytes at preflight. */
    freeBytes: bytes,
    /** The cap `--enforced` asked for, in bytes; absent when no cap was requested. */
    requestedBytes: bytes.optional(),
    /** Why the requested cap was not applied; absent when no cap was requested. */
    reason: z.string().optional(),
  }),
]);
export type EnforcementReport = z.infer<typeof enforcementReportSchema>;
