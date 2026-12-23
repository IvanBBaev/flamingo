import { z } from 'zod';

/** v0 marker: Phase 0 shape of a recipe (data-contracts §3.2, ADR 0008). */
export const RECIPE_CONTRACT_VERSION = 0;
export const RECIPE_SCHEMA_ID = 'memfit.recipe/0';

/**
 * One element of an argv array. Recipes never reach a shell, but command substitution in a
 * recipe is still rejected outright so that a copied shell line cannot pass review.
 */
const argvElementSchema = z
  .string()
  .min(1)
  .regex(/^(?![\s\S]*(?:\$\(|`))[\s\S]*$/, 'command substitution ($( or `) is not allowed');

const urlPathSchema = z.string().regex(/^\/[^\s?#]*$/, 'must be an absolute URL path');

/** How memfit spawns, probes and talks to one engine build. Unknown keys are rejected. */
export const recipeSchema = z.strictObject({
  schema: z.literal(RECIPE_SCHEMA_ID),
  /** File name without `.json`, e.g. `llama-cpp-brew`. */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lower-case letters, digits and dashes'),
  engine: z.string().min(1),
  /** SPDX identifier of the engine's licence. */
  licence: z.string().min(1),
  homepage: z.url({ protocol: /^https$/ }),
  /** Shown to the user, never executed. */
  install: z.strictObject({ hint: z.string().min(1) }),
  versionProbe: z.strictObject({
    argv: z.array(argvElementSchema).min(1),
    /** Regular expression with exactly one capture group: the version. */
    pattern: z.string().min(1),
  }),
  /** `${model}`, `${port}`, `${ctx}`, `${capMib}` and `${threads}` are the only placeholders. */
  launch: z.strictObject({
    argv: z.array(argvElementSchema).min(1),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), argvElementSchema).optional(),
  }),
  health: z.strictObject({
    path: urlPathSchema,
    readyStatus: z.int().min(100).max(599),
    timeoutMs: z.int().positive(),
  }),
  api: z.strictObject({
    kind: z.literal('openai-chat'),
    /** Path prefix of the OpenAI-compatible routes, e.g. `/v1`. */
    basePath: urlPathSchema,
    logprobs: z.boolean(),
  }),
  metrics: z.strictObject({ path: urlPathSchema }).optional(),
  /**
   * Engine versions this recipe is valid for. A range is one or more comparators separated by
   * single spaces, each `>=`, `>`, `<=`, `<` or `=` directly followed by `MAJOR.MINOR.PATCH`
   * (all must hold). Text that does not start with a comparator is a description, e.g. a
   * source build named by its pull request, and is never checked (P0-30).
   */
  versions: z.string().min(1),
  /** Public documentation the recipe is based on (ADR 0007). */
  source: z.array(z.url({ protocol: /^https$/ })).min(1),
});
export type Recipe = z.infer<typeof recipeSchema>;

/**
 * A probed engine version against the recipe's `versions` range: `unchecked` covers a
 * description, a probe that found no version and a version that is not `MAJOR.MINOR.PATCH`.
 */
export const versionCheckSchema = z.enum(['in-range', 'out-of-range', 'unchecked']);
export type VersionCheck = z.infer<typeof versionCheckSchema>;
