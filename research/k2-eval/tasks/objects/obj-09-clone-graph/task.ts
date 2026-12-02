import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-09-clone-graph',
  title: 'Deep clone that preserves cycles and sharing',
  category: 'objects',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['cloneGraph'],
  signature: 'export function cloneGraph<T>(value: T): T;',
  prompt: `Implement \`cloneGraph(value)\`, which deep-clones an object graph so that the clone
has exactly the same shape as the original, including cycles and shared references.

What is cloned (everything else, including primitives, functions, class instances, regular
expressions and other built-ins, is used as is, by reference):

- Arrays: a new array of the same length whose elements are cloned. Inputs have no holes and
  no extra non-index properties.
- Plain objects (prototype \`Object.prototype\` or \`null\`): a new object with the same
  prototype whose own enumerable string-keyed properties are cloned.
- \`Date\`: a new \`Date\` with the same time.
- \`Map\`: a new \`Map\` with entries in the same order, where both keys and values are cloned.
- \`Set\`: a new \`Set\` with items in the same order, each item cloned.

Identity rules: each original object that gets cloned is cloned exactly once. Wherever the
original graph reaches the same object more than once (two properties pointing at one object,
an object reachable through several paths, a Map key that is also a value elsewhere, or a
cycle back to an ancestor), the clone reaches the same single copy. No object of the clone
that was cloned is \`===\` to its original. The input is not modified.

Graphs can be deep: a linked chain of 10 000 nested plain objects must not overflow the call
stack.`,
};

type Clone = <T>(value: T) => T;

class Token {
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
}

export function check(mod: CandidateModule): void {
  const clone = fn<Clone>(mod, 'cloneGraph');
  eq(clone(5), 5, 'primitive');
  eq(clone(null), null, 'null');

  const shared = { s: [1, 2] };
  const token = new Token(1);
  const root: Record<string, unknown> = {
    a: shared,
    b: [shared, shared],
    when: new Date(42),
    token,
    re: /x/g,
  };
  root['self'] = root;
  const map = new Map<unknown, unknown>([
    [shared, 'by-key'],
    ['back', root],
  ]);
  root['map'] = map;
  root['set'] = new Set<unknown>([shared, 'v']);

  const copy = clone(root);
  assert.ok(copy !== root, 'root cloned');
  assert.ok(copy['self'] === copy, 'cycle points at the clone');
  const a = copy['a'] as typeof shared;
  assert.ok(a !== shared, 'shared object cloned');
  eq(a, { s: [1, 2] }, 'shared object content');
  assert.ok(a.s !== shared.s, 'nested array cloned');
  const b = copy['b'] as unknown[];
  assert.ok(b[0] === a && b[1] === a, 'sharing preserved inside an array');
  const when = copy['when'] as Date;
  assert.ok(when instanceof Date && when !== root['when'], 'date cloned');
  eq(when.getTime(), 42, 'date time');
  assert.ok(copy['token'] === token, 'class instance by reference');
  assert.ok(copy['re'] === root['re'], 'regexp by reference');
  const cmap = copy['map'] as Map<unknown, unknown>;
  assert.ok(cmap instanceof Map && cmap !== map, 'map cloned');
  const keys = [...cmap.keys()];
  assert.ok(keys[0] === a, 'map key is the shared clone');
  eq(keys[1], 'back', 'map key order');
  assert.ok(cmap.get('back') === copy, 'map value cycle');
  const cset = copy['set'] as Set<unknown>;
  assert.ok(cset instanceof Set && cset.has(a) && cset.has('v') && cset.size === 2, 'set cloned');
  eq([...cset][1], 'v', 'set order');
  assert.ok(root['self'] === root && (root['a'] as unknown) === shared, 'input unchanged');

  const bare = Object.create(null) as Record<string, unknown>;
  bare['k'] = { v: 1 };
  const bareCopy = clone(bare);
  eq(Object.getPrototypeOf(bareCopy), null, 'null prototype kept');
  assert.ok(bareCopy['k'] !== bare['k'], 'null-prototype object cloned deeply');

  type Node = { next: Node | null; n: number };
  const head: Node = { next: null, n: 0 };
  let tail = head;
  for (let i = 1; i < 10_000; i += 1) {
    const node: Node = { next: null, n: i };
    tail.next = node;
    tail = node;
  }
  tail.next = head;
  const chain = clone(head);
  let cursor = chain;
  for (let i = 0; i < 9_999; i += 1) cursor = cursor.next as Node;
  eq(cursor.n, 9_999, 'deep chain cloned');
  assert.ok(cursor.next === chain, 'deep chain closes on the cloned head');
}
