/**
 * Deterministic token stream: the same seed and prompt always give the same tokens and
 * logprobs. From `divergeAt` on, every token differs from the undiverged stream, which is
 * what parity tests need.
 */

/** Common English words; each is one token for most tokenizers when it has a leading space. */
export const VOCABULARY = [
  'the',
  'of',
  'and',
  'to',
  'in',
  'is',
  'that',
  'it',
  'was',
  'for',
  'on',
  'are',
  'as',
  'with',
  'his',
  'they',
  'at',
  'be',
  'this',
  'have',
  'from',
  'or',
  'one',
  'had',
  'by',
  'word',
  'but',
  'not',
  'what',
  'all',
  'were',
  'we',
  'when',
  'your',
  'can',
  'said',
  'there',
  'use',
  'an',
  'each',
  'which',
  'she',
  'do',
  'how',
  'their',
  'if',
  'will',
  'up',
  'other',
  'about',
  'out',
  'many',
  'then',
  'them',
  'these',
  'so',
  'some',
  'her',
  'would',
  'make',
  'like',
  'him',
  'into',
  'time',
] as const;

/** FNV-1a over UTF-16 code units, 32 bit. */
export function fnv1a(text: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** mulberry32: small, fast, deterministic. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whitespace-separated words: FakeEngine's tokenizer. */
export function countTokens(text: string): number {
  let count = 0;
  for (const part of text.split(/\s+/)) if (part !== '') count += 1;
  return count;
}

export type PromptTokenizer = {
  readonly tokenizer: 'words' | 'irregular';
  readonly tokensPerWord: number;
  readonly templateTokens: number;
};

/** Word index from which the `irregular` tokenizer charges its second extra token. */
export const IRREGULAR_BREAK_WORDS = 2048;

/**
 * Prompt tokens as FakeEngine reports them: the chat template's tokens plus the prompt's.
 * `words`: `round(words * tokensPerWord)`. `irregular`: word `i` costs one token, one more
 * when `i % 4 === 3`, and from word 2048 on one more again when `i` is even, so the rate
 * changes from 1.25 to 1.75 tokens per word and no straight line fits every length.
 */
export function promptTokens(text: string, tokenizer: PromptTokenizer): number {
  const words = countTokens(text);
  let tokens: number;
  if (tokenizer.tokenizer === 'irregular') {
    tokens = words + Math.floor(words / 4);
    const late = Math.max(0, words - IRREGULAR_BREAK_WORDS);
    tokens += Math.ceil(late / 2);
  } else {
    tokens = Math.round(words * tokenizer.tokensPerWord);
  }
  return tokenizer.templateTokens + tokens;
}

/** The leading words `text` shares with `previous`, joined by single spaces. */
export function sharedPrefix(text: string, previous: string): string {
  const words = text.split(/\s+/).filter((word) => word !== '');
  const before = previous.split(/\s+/).filter((word) => word !== '');
  let count = 0;
  while (count < words.length && words[count] === before[count]) count += 1;
  return words.slice(0, count).join(' ');
}

export type TopLogprob = { readonly token: string; readonly logprob: number };
export type FakeToken = {
  readonly text: string;
  readonly logprob: number;
  readonly top: readonly TopLogprob[];
};

const ALT_SALT = 0x9e3779b9;

function pick(next: () => number): number {
  return Math.floor(next() * VOCABULARY.length) % VOCABULARY.length;
}

/** Generates `count` tokens for `prompt` under `seed`. */
export function generateTokens(
  seed: number,
  prompt: string,
  count: number,
  divergeAt: number | null,
  topN = 0,
): FakeToken[] {
  const base = mulberry32(fnv1a(prompt, seed));
  const alt = mulberry32(fnv1a(prompt, (seed ^ ALT_SALT) >>> 0));
  const tokens: FakeToken[] = [];
  for (let k = 0; k < count; k += 1) {
    let index = pick(base);
    const logprob = -Math.round(base() * 4000) / 1000;
    const altStep = 1 + (pick(alt) % (VOCABULARY.length - 1));
    if (divergeAt !== null && k >= divergeAt) index = (index + altStep) % VOCABULARY.length;
    const text = ` ${VOCABULARY[index] ?? 'the'}`;
    const top: TopLogprob[] = [];
    for (let j = 0; j < topN; j += 1) {
      const word = VOCABULARY[(index + j) % VOCABULARY.length] ?? 'the';
      top.push({ token: ` ${word}`, logprob: j === 0 ? logprob : logprob - j - 0.5 });
    }
    tokens.push({ text, logprob, top });
  }
  return tokens;
}
