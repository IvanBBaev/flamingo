import { createHash } from 'node:crypto';

/**
 * Fixed, deterministic parity prompts. Each asks for a long answer so a temperature-0 run
 * fills `PARITY_MAX_TOKENS` instead of stopping early. Changing any of these values changes
 * `PARITY_PROMPT_SHA256`, which invalidates every stored reference (it is part of the key).
 */
export const PARITY_PROMPTS: readonly string[] = [
  'Explain step by step how a hash table handles collisions. Write at least three paragraphs.',
  'Write a short story about a lighthouse keeper who finds a message in a bottle.',
  'List the planets of the solar system in order from the Sun and describe each in two sentences.',
];

/** Tokens generated per parity prompt. */
export const PARITY_MAX_TOKENS = 64;

/** Alternatives requested per token when the engine gives logprobs. */
export const PARITY_TOP_LOGPROBS = 5;

/** sha256 of everything that shapes a parity request. */
export const PARITY_PROMPT_SHA256 = createHash('sha256')
  .update(
    JSON.stringify({
      prompts: PARITY_PROMPTS,
      maxTokens: PARITY_MAX_TOKENS,
      topLogprobs: PARITY_TOP_LOGPROBS,
      temperature: 0,
    }),
  )
  .digest('hex');
