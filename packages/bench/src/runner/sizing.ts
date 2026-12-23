import { canonicalSha256 } from '@memfit/contracts';
import { chatCompletion, joinUrl, type Clock } from '../client/index.ts';
import {
  buildPrompt,
  promptTarget,
  WORKLOADS,
  type PromptSize,
  type WorkloadName,
} from '../workloads/index.ts';
import { sizePrompts, type CountPrompt } from '../workloads/sizing.ts';
import type { EngineSession, LaunchValues } from './index.ts';

/** Sizes found earlier in a matrix, keyed by recipe, executable and model digests and name. */
export type SizeCache = Map<string, PromptSize>;

/** Null when a digest is unknown: such a session never shares its sizes. */
function digestKey(session: EngineSession, modelSha256: string): string | null {
  const recipe = session.build?.recipeSha256;
  const executable = session.build?.executableSha256;
  if (!recipe || !executable) return null;
  return canonicalSha256({ recipe, executable, model: modelSha256 });
}

export type SizingOptions = {
  readonly session: EngineSession;
  readonly values: LaunchValues;
  /** The workloads that will run; unsized ones (`sustained`) are left out. */
  readonly names: readonly WorkloadName[];
  readonly modelSha256: string;
  readonly cache?: SizeCache;
  readonly now: Clock;
  readonly requestTimeoutMs: number;
  readonly signal?: AbortSignal;
};

export type SizingResult = {
  readonly sizes: ReadonlyMap<WorkloadName, PromptSize>;
  /** Engine start, requests and stop of the pass; null when no pass ran. */
  readonly ms: number | null;
};

/**
 * The sizing pass of one engine session and model (P0-32): launch the engine, send the
 * `max_tokens: 1` sizing requests over the OpenAI chat route, stop the engine. Sizes in
 * `cache` for the same digests are reused; with all of them there, nothing is launched.
 */
export async function sizingPass(options: SizingOptions): Promise<SizingResult> {
  const { session, signal } = options;
  const key = digestKey(session, options.modelSha256);
  const sizes = new Map<WorkloadName, PromptSize>();
  const missing: WorkloadName[] = [];
  for (const name of options.names) {
    if (promptTarget(WORKLOADS[name]) === null) continue;
    const known = key === null ? undefined : options.cache?.get(`${key}|${name}`);
    if (known) sizes.set(name, known);
    else missing.push(name);
  }
  if (missing.length === 0) return { sizes, ms: null };

  const start = options.now();
  const engine = await session.launch(options.values, signal);
  try {
    const apiBase = joinUrl(engine.baseUrl, session.basePath);
    const count: CountPrompt = async (label, words) => {
      try {
        const result = await chatCompletion(
          apiBase,
          { prompt: buildPrompt(label, words), maxTokens: 1, stream: false },
          {
            timeoutMs: options.requestTimeoutMs,
            ...(signal === undefined ? {} : { signal }),
          },
        );
        const tokens = result.promptTokens;
        return tokens !== null && Number.isSafeInteger(tokens) && tokens > 0 ? tokens : 'no-usage';
      } catch (error) {
        if (signal?.aborted) throw error;
        return 'failed';
      }
    };
    const found = await sizePrompts(
      missing.map((name) => WORKLOADS[name]),
      count,
    );
    for (const [name, size] of found) {
      sizes.set(name, size);
      if (key !== null) options.cache?.set(`${key}|${name}`, size);
    }
  } finally {
    await engine.stop();
  }
  return { sizes, ms: options.now() - start };
}
