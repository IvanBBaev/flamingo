import { canonicalSha256, type MemorySeries } from '@memfit/contracts';
import { chatCompletion, joinUrl, type Clock } from '../client/index.ts';
import {
  buildPrompt,
  promptTarget,
  WORKLOADS,
  type PromptSize,
  type WorkloadName,
} from '../workloads/index.ts';
import { sizePrompts, type CountPrompt } from '../workloads/sizing.ts';
import { EngineDeathError, engineDeath, NO_SAMPLES, type EngineExit } from './death.ts';
import { lastOutput } from './guarded.ts';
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
  /** Replaced by `~` in the output of an engine that ended. */
  readonly home: string;
  readonly signal?: AbortSignal;
  /** Called before the engine starts, and only when it has to; a rejection stops the pass. */
  readonly beforeLaunch?: () => Promise<void>;
  /** Samples the engine's memory until `stop` aborts; only a death uses the series. */
  readonly observe?: (pid: number, stop: AbortSignal) => Promise<MemorySeries>;
};

/** An engine that ended during the pass, and the workloads that have no size because of it. */
export type SizingDeath = {
  readonly names: readonly WorkloadName[];
  readonly phase: 'launch' | 'sizing';
  readonly exit: EngineExit;
  readonly argv: readonly string[];
  readonly memory: MemorySeries;
  /** The engine's last stderr lines, already redacted; empty without any. */
  readonly stderrTail: string;
};

export type SizingResult = {
  readonly sizes: ReadonlyMap<WorkloadName, PromptSize>;
  /** Engine start, requests and stop of the pass; null when no pass ran. */
  readonly ms: number | null;
  readonly death?: SizingDeath;
};

/**
 * The sizing pass of one engine session and model (P0-32): launch the engine, send the
 * `max_tokens: 1` sizing requests over the OpenAI chat route, stop the engine. Sizes in
 * `cache` for the same digests are reused; with all of them there, nothing is launched. An
 * engine that ends during the pass is reported in `death`, and its failed sizes are not kept.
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
  await options.beforeLaunch?.();

  const start = options.now();
  const stopSampling = new AbortController();
  let sampled: Promise<MemorySeries> | undefined;
  const observe = (pid: number) => {
    sampled ??= options.observe?.(pid, stopSampling.signal);
    void sampled?.catch(() => undefined);
  };
  const series = async () => {
    stopSampling.abort();
    return (await sampled?.catch(() => undefined)) ?? NO_SAMPLES;
  };
  let engine;
  try {
    engine = await session.launch(options.values, signal, observe);
  } catch (error) {
    const memory = await series();
    if (signal?.aborted || !(error instanceof EngineDeathError)) throw error;
    const { exit, argv, stderrTail } = error;
    const death: SizingDeath = { names: missing, phase: 'launch', exit, argv, memory, stderrTail };
    return { sizes, ms: options.now() - start, death };
  }
  let death: SizingDeath | undefined;
  try {
    observe(engine.pid);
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
    const unsized = [...found].filter(([, size]) => size.reason !== null).map(([name]) => name);
    const exit = unsized.length > 0 ? await engineDeath(engine) : null;
    if (exit !== null) {
      const memory = await series();
      const stderrTail = await lastOutput(engine, options.home);
      death = { names: unsized, phase: 'sizing', exit, argv: engine.argv, memory, stderrTail };
    }
    for (const [name, size] of found) {
      if (death?.names.includes(name)) continue;
      sizes.set(name, size);
      if (key !== null) options.cache?.set(`${key}|${name}`, size);
    }
  } finally {
    await series();
    await engine.stop();
  }
  return { sizes, ms: options.now() - start, ...(death === undefined ? {} : { death }) };
}
