import { canonicalSha256 } from '@memfit/contracts';
import { CODE } from './code.ts';
import { PROSE } from './prose.ts';

/** The passages in their fixed order: prose and code by turns, so any length holds both. */
export const CORPUS: readonly string[] = PROSE.flatMap((prose, i) => [prose, CODE[i] as string]);

/** sha256 of the canonical JSON of the passages; the record's `requests.corpusSha256`. */
export const CORPUS_SHA256 = canonicalSha256(CORPUS);

/** Each passage as its words, every word with the whitespace that follows it. */
const PASSAGES = CORPUS.map((passage) => `${passage}\n\n`.match(/\S+\s+/g) ?? []);

/** Deterministic pseudo-random numbers for a label: FNV-1a seed, xorshift32 steps. */
function randomFor(label: string): () => number {
  let state = 0x9e3779b9;
  for (let i = 0; i < label.length; i += 1) {
    state = Math.imul(state ^ label.charCodeAt(i), 0x01000193) >>> 0;
  }
  state ||= 1; // xorshift never leaves 0
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
}

/**
 * Exactly `words` words of the corpus, which starts again when it runs out. The word count
 * alone decides which passages are used and which one is cut; the label decides the order of
 * the uncut ones, and the cut one stands last. So prompts of one length have the same token
 * count in any tokenizer, up to their label, and the count grows with the length: code has
 * about twice the tokens per word of prose, and a free choice would leave the measured band.
 */
export function corpusText(label: string, words: number): string {
  const random = randomFor(label);
  const out: string[] = [];
  let left = words;
  while (left > 0) {
    const whole: string[][] = [];
    let cut: string[] = [];
    for (const passage of PASSAGES) {
      if (passage.length > left) {
        cut = passage.slice(0, left);
        left = 0;
        break;
      }
      whole.push(passage);
      left -= passage.length;
    }
    for (let i = whole.length - 1; i > 0; i -= 1) {
      const j = random() % (i + 1);
      [whole[i], whole[j]] = [whole[j] as string[], whole[i] as string[]];
    }
    for (const passage of [...whole, cut]) out.push(passage.join(''));
  }
  return out.join('').trimEnd();
}
