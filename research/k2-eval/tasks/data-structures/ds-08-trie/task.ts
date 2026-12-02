import { ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-08-trie',
  title: 'Prefix tree with removal',
  category: 'data-structures',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['Trie'],
  signature: `export class Trie {
  insert(word: string): boolean;
  has(word: string): boolean;
  remove(word: string): boolean;
  withPrefix(prefix: string): string[];
  get size(): number;
}`,
  prompt: `Implement the class \`Trie\`, a set of strings organised as a prefix tree. Strings are
treated as sequences of UTF-16 code units; the empty string is a valid word.

- \`insert(word)\` adds the word; it returns \`true\` if the word was new and \`false\` if it
  was already present.
- \`has(word)\` tells whether the word itself was inserted (a mere prefix of a stored word
  does not count).
- \`remove(word)\` deletes the word and returns whether it was present. Other words, including
  longer words that start with it and shorter words it starts with, must stay intact.
- \`withPrefix(prefix)\` returns every stored word that starts with \`prefix\` (the prefix
  itself included if stored), sorted ascending by the default JavaScript string order.
  \`withPrefix('')\` returns every word.
- \`size\` is the number of stored words.`,
};

type TrieLike = {
  insert(word: string): boolean;
  has(word: string): boolean;
  remove(word: string): boolean;
  withPrefix(prefix: string): string[];
  readonly size: number;
};

export function check(mod: CandidateModule): void {
  const Trie = ctor<new () => TrieLike>(mod, 'Trie');
  const t = new Trie();
  eq(
    [t.insert('car'), t.insert('cart'), t.insert('care'), t.insert('car')],
    [true, true, true, false],
    'insert',
  );
  eq([t.has('car'), t.has('ca'), t.has('carts'), t.size], [true, false, false, 3], 'has');
  eq(t.withPrefix('car'), ['car', 'care', 'cart'], 'withPrefix');
  eq(t.withPrefix('cat'), [], 'no match');
  eq([t.remove('car'), t.remove('car'), t.remove('ca')], [true, false, false], 'remove');
  eq([t.has('cart'), t.has('care'), t.size], [true, true, 2], 'longer words survive');
  eq(t.withPrefix('ca'), ['care', 'cart'], 'after remove');
  eq([t.insert(''), t.has(''), t.withPrefix('')], [true, true, ['', 'care', 'cart']], 'empty word');
  eq([t.remove('cart'), t.has('care'), t.withPrefix('car')], [true, true, ['care']], 'sibling');
  eq([t.insert('Zebra'), t.withPrefix('')], [true, ['', 'Zebra', 'care']], 'code-unit order');

  const next = rng(8080);
  const subject = new Trie();
  const model = new Set<string>();
  const alphabet = 'abc';
  const word = (): string => {
    let w = '';
    const length = randInt(next, 0, 5);
    for (let i = 0; i < length; i += 1) w += alphabet[randInt(next, 0, 2)] ?? '';
    return w;
  };
  for (let step = 0; step < 3000; step += 1) {
    const op = randInt(next, 0, 9);
    const w = word();
    if (op < 4) {
      eq(subject.insert(w), !model.has(w), `insert ${w} at step ${step}`);
      model.add(w);
    } else if (op < 7) {
      eq(subject.remove(w), model.has(w), `remove ${w} at step ${step}`);
      model.delete(w);
    } else if (op < 8) {
      eq(subject.has(w), model.has(w), `has ${w} at step ${step}`);
    } else {
      const expected = [...model].filter((m) => m.startsWith(w)).sort();
      eq(subject.withPrefix(w), expected, `withPrefix ${w} at step ${step}`);
      eq(subject.size, model.size, `size at step ${step}`);
    }
  }
}
