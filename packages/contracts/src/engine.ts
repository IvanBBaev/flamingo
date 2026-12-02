import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const ENGINE_CONTRACT_VERSION = 0;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const launchSpecSchema = z.looseObject({});
export type LaunchSpec = z.infer<typeof launchSpecSchema>;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const capabilitiesSchema = z.looseObject({});
export type Capabilities = z.infer<typeof capabilitiesSchema>;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const engineEventSchema = z.looseObject({});
export type EngineEvent = z.infer<typeof engineEventSchema>;

/** Placeholder; the real value set lands in W0-01. */
export const exitClassSchema = z.string();
export type ExitClass = z.infer<typeof exitClassSchema>;
