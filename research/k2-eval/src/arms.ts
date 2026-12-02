// The arms of the K2 experiment (joint session CP7) as plain data. Nothing here starts an engine:
// the caller brings each endpoint up (recipe, cap, warm cache) and hands over its URL.
import { z } from 'zod';

/**
 * `candidate` (arm A: the large model paged under the cap), `margin-reference` (arm B: the best
 * dense model resident in the same budget) and `segment-check` (arm C: a resident low-bit quant
 * at the 16 GB reference). A vs B is gated; A vs C is reported.
 */
export const ARM_ROLES = ['candidate', 'margin-reference', 'segment-check'] as const;
export type ArmRole = (typeof ARM_ROLES)[number];

/** File-safe label: it names the arm's result file, so it can never leave the results directory. */
export const ARM_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const ArmSchema = z
  .object({
    /** Unique within a run directory, e.g. `A-8GB`, `B-8GB`, `C-16GB`. */
    label: z.string().regex(ARM_LABEL),
    role: z.enum(ARM_ROLES),
    /** Memory budget in GB the arm ran under; `null` when the arm is not capped. */
    budgetGb: z.number().positive().nullable(),
    /** Model name sent as `model` and recorded, e.g. the GGUF file name and quant. */
    model: z.string().min(1),
  })
  .strict();

export type Arm = z.infer<typeof ArmSchema>;

/** Generation settings shared by every request of an arm; fixed for the whole run. */
export const GenerationSchema = z
  .object({
    /** Always 0 in K2: the arms are compared on deterministic answers. */
    temperature: z.literal(0),
    /** Upper bound of completion tokens per task. */
    maxTokens: z.number().int().positive(),
    /** Sent as `seed` when set (engines that sample at temperature 0 anyway). */
    seed: z.number().int().nonnegative().nullable(),
  })
  .strict();

export type Generation = z.infer<typeof GenerationSchema>;

export const DEFAULT_GENERATION: Generation = { temperature: 0, maxTokens: 4096, seed: null };

/** Throws a readable error unless `arm` is a valid arm. */
export function parseArm(arm: unknown): Arm {
  const parsed = ArmSchema.safeParse(arm);
  if (!parsed.success) throw new TypeError(`invalid K2 arm: ${parsed.error.message}`);
  return parsed.data;
}
