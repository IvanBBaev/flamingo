import { parseArgs } from 'node:util';

/** Scripted behaviour of one FakeEngine instance (engine-contract §7). */
export type FakeEngineOptions = {
  /** Loopback port; 0 picks a free one. */
  readonly port?: number;
  /** Seed of the deterministic token stream. */
  readonly seed?: number;
  /** Decode rate in tokens per second. */
  readonly decodeRate?: number;
  /** Prefill rate in prompt tokens per second. */
  readonly prefillRate?: number;
  /** Completion index from which tokens differ from the undiverged stream (parity tests). */
  readonly divergeAt?: number | null;
  /** MiB allocated and touched at start-up, so the process footprint grows for real. */
  readonly rssMib?: number;
  /** Milliseconds `/health` answers 503 before it turns 200. */
  readonly loadMs?: number;
  /** Context size in tokens; longer requests are rejected with 400. */
  readonly ctx?: number;
  /** Model path or name, reported by `/v1/models`. */
  readonly model?: string;
  /** Prompt tokens per whitespace word of the `words` tokenizer (1 by default). */
  readonly tokensPerWord?: number;
  /** Tokens the chat template adds to every prompt; part of the reported prompt count. */
  readonly templateTokens?: number;
  /** `words` (linear) or `irregular`: a cost per word that depends on its position. */
  readonly tokenizer?: FakeTokenizer;
  /** `full` usage, or `no-prompt`: usage without `prompt_tokens` (an engine that hides it). */
  readonly usage?: FakeUsage;
  /**
   * The first tokens of every answer are sent as `reasoning_content`, the rest as `content`.
   * Both kinds count towards `max_tokens` and `completion_tokens`.
   */
  readonly reasoningTokens?: number;
  /**
   * Cached prompt tokens to report (at most the prompt's own): a fixed number, or `prefix`,
   * the leading words shared with the request before. Only reported: prefill keeps its rate.
   */
  readonly cachedTokens?: FakeCachedTokens | null;
  /**
   * Report the engine's own `timings`: the rates of its wall clock times this factor
   * (1 agrees with the clock, 1.2 claims to be 20 % faster).
   */
  readonly engineTimings?: number | null;
  /** `finish_reason` of every answer. */
  readonly finishReason?: string;
  /** Mark every answer with `truncated: true`, as for a prompt that was cut. */
  readonly truncatedPrompt?: boolean;
  /** Finish every answer without a token. */
  readonly emptyAnswer?: boolean;
  /** Milliseconds every answer pauses before token `stallAtToken`. */
  readonly stallMs?: number;
  /** Index of the token `stallMs` delays; reasoning tokens count. */
  readonly stallAtToken?: number;
  /** Die this many milliseconds after the start, without ever listening. */
  readonly dieLaunchMs?: number | null;
  /** Die once this many tokens were sent, over all requests; 0 dies before the first one. */
  readonly dieAfterTokens?: number | null;
  /** Die after this many milliseconds without a chat request, counted from readiness. */
  readonly dieIdleMs?: number | null;
  /** How to die: an exit code or a signal. */
  readonly dieWith?: number | FakeDeathSignal;
  /** Text written to stderr right before dying. */
  readonly dieStderr?: string;
  /** Milliseconds the chat route still answers 503 after `/health` turned 200. */
  readonly chatLoadMs?: number;
  /** Version `--version` prints. */
  readonly engineVersion?: string;
  /** Model name in `/v1/models` and in answers; `model` when null. */
  readonly servedModel?: string | null;
};

/** Default version FakeEngine prints for `--version` (a recipe's version probe matches it). */
export const FAKE_ENGINE_VERSION = '0.0.0';

export const FAKE_TOKENIZERS = ['words', 'irregular'] as const;
export type FakeTokenizer = (typeof FAKE_TOKENIZERS)[number];
export const FAKE_USAGES = ['full', 'no-prompt'] as const;
export type FakeUsage = (typeof FAKE_USAGES)[number];

export type FakeCachedTokens = number | 'prefix';
export const FAKE_DEATH_SIGNALS = [
  'SIGKILL',
  'SIGTERM',
  'SIGINT',
  'SIGHUP',
  'SIGABRT',
  'SIGSEGV',
  'SIGBUS',
] as const;
export type FakeDeathSignal = (typeof FAKE_DEATH_SIGNALS)[number];

export type ResolvedFakeEngineOptions = {
  readonly port: number;
  readonly seed: number;
  readonly decodeRate: number;
  readonly prefillRate: number;
  readonly divergeAt: number | null;
  readonly rssMib: number;
  readonly loadMs: number;
  readonly ctx: number;
  readonly model: string;
  readonly tokensPerWord: number;
  readonly templateTokens: number;
  readonly tokenizer: FakeTokenizer;
  readonly usage: FakeUsage;
  readonly reasoningTokens: number;
  readonly cachedTokens: FakeCachedTokens | null;
  readonly engineTimings: number | null;
  readonly finishReason: string;
  readonly truncatedPrompt: boolean;
  readonly emptyAnswer: boolean;
  readonly stallMs: number;
  readonly stallAtToken: number;
  readonly dieLaunchMs: number | null;
  readonly dieAfterTokens: number | null;
  readonly dieIdleMs: number | null;
  readonly dieWith: number | FakeDeathSignal;
  readonly dieStderr: string;
  readonly chatLoadMs: number;
  readonly engineVersion: string;
  readonly servedModel: string | null;
};

export const FAKE_ENGINE_DEFAULTS = {
  port: 0,
  seed: 1,
  decodeRate: 50,
  prefillRate: 1000,
  divergeAt: null,
  rssMib: 0,
  loadMs: 0,
  ctx: 32768,
  model: 'fake-model',
  tokensPerWord: 1,
  templateTokens: 0,
  tokenizer: 'words',
  usage: 'full',
  reasoningTokens: 0,
  cachedTokens: null,
  engineTimings: null,
  finishReason: 'length',
  truncatedPrompt: false,
  emptyAnswer: false,
  stallMs: 0,
  stallAtToken: 0,
  dieLaunchMs: null,
  dieAfterTokens: null,
  dieIdleMs: null,
  dieWith: 1,
  dieStderr: '',
  chatLoadMs: 0,
  engineVersion: FAKE_ENGINE_VERSION,
  servedModel: null,
} as const satisfies ResolvedFakeEngineOptions;

function check(name: string, value: number, min: number, integer: boolean): number {
  if (!Number.isFinite(value) || value < min || (integer && !Number.isInteger(value))) {
    throw new RangeError(`--${name} must be ${integer ? 'an integer' : 'a number'} >= ${min}`);
  }
  return value;
}

export function resolveOptions(options: FakeEngineOptions = {}): ResolvedFakeEngineOptions {
  const merged = { ...FAKE_ENGINE_DEFAULTS, ...stripUndefined(options) };
  return {
    port: check('port', merged.port, 0, true),
    seed: check('seed', merged.seed, 0, true),
    decodeRate: check('decode-rate', merged.decodeRate, Number.MIN_VALUE, false),
    prefillRate: check('prefill-rate', merged.prefillRate, Number.MIN_VALUE, false),
    divergeAt: merged.divergeAt === null ? null : check('diverge-at', merged.divergeAt, 0, true),
    rssMib: check('rss-mib', merged.rssMib, 0, true),
    loadMs: check('load-ms', merged.loadMs, 0, true),
    ctx: check('ctx', merged.ctx, 1, true),
    model: merged.model,
    tokensPerWord: check('tokens-per-word', merged.tokensPerWord, Number.MIN_VALUE, false),
    templateTokens: check('template-tokens', merged.templateTokens, 0, true),
    tokenizer: oneOf('tokenizer', merged.tokenizer, FAKE_TOKENIZERS),
    usage: oneOf('usage', merged.usage, FAKE_USAGES),
    reasoningTokens: check('reasoning-tokens', merged.reasoningTokens, 0, true),
    cachedTokens:
      merged.cachedTokens === null || merged.cachedTokens === 'prefix'
        ? merged.cachedTokens
        : check('cached-tokens', merged.cachedTokens, 0, true),
    engineTimings: orNull(merged.engineTimings, (value) =>
      check('engine-timings', value, Number.MIN_VALUE, false),
    ),
    finishReason: word('finish-reason', merged.finishReason),
    truncatedPrompt: merged.truncatedPrompt,
    emptyAnswer: merged.emptyAnswer,
    stallMs: check('stall-ms', merged.stallMs, 0, true),
    stallAtToken: check('stall-at-token', merged.stallAtToken, 0, true),
    dieLaunchMs: orNull(merged.dieLaunchMs, (value) => check('die-launch-ms', value, 0, true)),
    dieAfterTokens: orNull(merged.dieAfterTokens, (value) =>
      check('die-after-tokens', value, 0, true),
    ),
    dieIdleMs: orNull(merged.dieIdleMs, (value) => check('die-idle-ms', value, 0, true)),
    dieWith: death(merged.dieWith),
    dieStderr: merged.dieStderr,
    chatLoadMs: check('chat-load-ms', merged.chatLoadMs, 0, true),
    engineVersion: word('engine-version', merged.engineVersion),
    servedModel: merged.servedModel,
  };
}

function orNull(value: number | null, verify: (value: number) => number): number | null {
  return value === null ? null : verify(value);
}

function word(name: string, value: string): string {
  if (!/^\S+$/.test(value)) throw new RangeError(`--${name} must be one word`);
  return value;
}

function death(value: number | string): number | FakeDeathSignal {
  if (typeof value === 'string') return oneOf('die-with', value, FAKE_DEATH_SIGNALS);
  if (check('die-with', value, 0, true) > 255) throw new RangeError('--die-with must be <= 255');
  return value;
}

function oneOf<T extends string>(name: string, value: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new RangeError(`--${name} must be one of ${allowed.join(', ')}`);
  }
  return value as T;
}

function stripUndefined(options: FakeEngineOptions): FakeEngineOptions {
  return Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined),
  ) as FakeEngineOptions;
}

const FLAGS = {
  port: 'port',
  seed: 'seed',
  decodeRate: 'decode-rate',
  prefillRate: 'prefill-rate',
  divergeAt: 'diverge-at',
  rssMib: 'rss-mib',
  loadMs: 'load-ms',
  ctx: 'ctx',
  tokensPerWord: 'tokens-per-word',
  templateTokens: 'template-tokens',
  reasoningTokens: 'reasoning-tokens',
  engineTimings: 'engine-timings',
  stallMs: 'stall-ms',
  stallAtToken: 'stall-at-token',
  dieLaunchMs: 'die-launch-ms',
  dieAfterTokens: 'die-after-tokens',
  dieIdleMs: 'die-idle-ms',
  chatLoadMs: 'chat-load-ms',
} as const;

const STRING_FLAGS = {
  model: 'model',
  tokenizer: 'tokenizer',
  usage: 'usage',
  finishReason: 'finish-reason',
  dieStderr: 'die-stderr',
  engineVersion: 'engine-version',
  servedModel: 'served-model',
} as const;

/** Flags that take a number or a word. */
const MIXED_FLAGS = { cachedTokens: 'cached-tokens', dieWith: 'die-with' } as const;

/** Flags without a value. */
const SWITCHES = { truncatedPrompt: 'truncated-prompt', emptyAnswer: 'empty-answer' } as const;

/** Command-line flags of `bin.mjs` for `options` (only the ones that are set). */
export function fakeEngineArgs(options: FakeEngineOptions = {}): string[] {
  const args: string[] = [];
  for (const [key, flag] of Object.entries(FLAGS) as [keyof typeof FLAGS, string][]) {
    const value = options[key];
    if (value !== undefined && value !== null) args.push(`--${flag}`, String(value));
  }
  for (const [key, flag] of Object.entries(STRING_FLAGS) as [keyof typeof STRING_FLAGS, string][]) {
    const value = options[key];
    if (value === undefined || value === null) continue;
    // `parseArgs` takes a separate value that starts with a dash for a flag.
    if (value.startsWith('-')) args.push(`--${flag}=${value}`);
    else args.push(`--${flag}`, value);
  }
  for (const [key, flag] of Object.entries(MIXED_FLAGS) as [keyof typeof MIXED_FLAGS, string][]) {
    const value = options[key];
    if (value !== undefined && value !== null) args.push(`--${flag}`, String(value));
  }
  for (const [key, flag] of Object.entries(SWITCHES) as [keyof typeof SWITCHES, string][]) {
    if (options[key] === true) args.push(`--${flag}`);
  }
  return args;
}

/** Parses the flags of `bin.mjs`; throws on unknown flags or bad values. */
export function parseFakeEngineArgs(argv: readonly string[]): ResolvedFakeEngineOptions {
  const { values } = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      ...Object.fromEntries(
        [
          ...Object.values(FLAGS),
          ...Object.values(STRING_FLAGS),
          ...Object.values(MIXED_FLAGS),
        ].map((flag) => [flag, { type: 'string' }]),
      ),
      ...Object.fromEntries(Object.values(SWITCHES).map((flag) => [flag, { type: 'boolean' }])),
    } as Record<string, { type: 'string' | 'boolean' }>,
  });
  const number = (flag: string): number | undefined => {
    const raw = values[flag];
    return typeof raw === 'string' ? Number(raw) : undefined;
  };
  const text = (flag: string): string | undefined => {
    const raw = values[flag];
    return typeof raw === 'string' ? raw : undefined;
  };
  const mixed = (flag: string): number | string | undefined => {
    const raw = text(flag);
    return raw !== undefined && /^[\d.]+$/.test(raw) ? Number(raw) : raw;
  };
  const cachedTokens = mixed(MIXED_FLAGS.cachedTokens);
  if (typeof cachedTokens === 'string' && cachedTokens !== 'prefix') {
    throw new RangeError('--cached-tokens must be an integer >= 0 or prefix');
  }
  return resolveOptions({
    port: number(FLAGS.port),
    seed: number(FLAGS.seed),
    decodeRate: number(FLAGS.decodeRate),
    prefillRate: number(FLAGS.prefillRate),
    divergeAt: number(FLAGS.divergeAt),
    rssMib: number(FLAGS.rssMib),
    loadMs: number(FLAGS.loadMs),
    ctx: number(FLAGS.ctx),
    model: text(STRING_FLAGS.model),
    tokensPerWord: number(FLAGS.tokensPerWord),
    templateTokens: number(FLAGS.templateTokens),
    tokenizer: text(STRING_FLAGS.tokenizer) as FakeTokenizer | undefined,
    usage: text(STRING_FLAGS.usage) as FakeUsage | undefined,
    reasoningTokens: number(FLAGS.reasoningTokens),
    cachedTokens,
    engineTimings: number(FLAGS.engineTimings),
    finishReason: text(STRING_FLAGS.finishReason),
    truncatedPrompt: values[SWITCHES.truncatedPrompt] === true,
    emptyAnswer: values[SWITCHES.emptyAnswer] === true,
    stallMs: number(FLAGS.stallMs),
    stallAtToken: number(FLAGS.stallAtToken),
    dieLaunchMs: number(FLAGS.dieLaunchMs),
    dieAfterTokens: number(FLAGS.dieAfterTokens),
    dieIdleMs: number(FLAGS.dieIdleMs),
    dieWith: mixed(MIXED_FLAGS.dieWith) as number | FakeDeathSignal | undefined,
    dieStderr: text(STRING_FLAGS.dieStderr),
    chatLoadMs: number(FLAGS.chatLoadMs),
    engineVersion: text(STRING_FLAGS.engineVersion),
    servedModel: text(STRING_FLAGS.servedModel),
  });
}
