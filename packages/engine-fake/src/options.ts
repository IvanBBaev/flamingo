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
};

export const FAKE_TOKENIZERS = ['words', 'irregular'] as const;
export type FakeTokenizer = (typeof FAKE_TOKENIZERS)[number];
export const FAKE_USAGES = ['full', 'no-prompt'] as const;
export type FakeUsage = (typeof FAKE_USAGES)[number];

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
  };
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
} as const;

const STRING_FLAGS = { model: 'model', tokenizer: 'tokenizer', usage: 'usage' } as const;

/** Command-line flags of `bin.mjs` for `options` (only the ones that are set). */
export function fakeEngineArgs(options: FakeEngineOptions = {}): string[] {
  const args: string[] = [];
  for (const [key, flag] of Object.entries(FLAGS) as [keyof typeof FLAGS, string][]) {
    const value = options[key];
    if (value !== undefined && value !== null) args.push(`--${flag}`, String(value));
  }
  for (const [key, flag] of Object.entries(STRING_FLAGS) as [keyof typeof STRING_FLAGS, string][]) {
    const value = options[key];
    if (value !== undefined) args.push(`--${flag}`, value);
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
        [...Object.values(FLAGS), ...Object.values(STRING_FLAGS)].map((flag) => [
          flag,
          { type: 'string' },
        ]),
      ),
    } as Record<string, { type: 'string' }>,
  });
  const number = (flag: string): number | undefined => {
    const raw = values[flag];
    return typeof raw === 'string' ? Number(raw) : undefined;
  };
  const text = (flag: string): string | undefined => {
    const raw = values[flag];
    return typeof raw === 'string' ? raw : undefined;
  };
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
  });
}
