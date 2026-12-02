import { assert, ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-11-text-buffer-undo',
  title: 'Text buffer with undo, redo and typing coalescing',
  category: 'data-structures',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['TextBuffer'],
  signature: `export class TextBuffer {
  constructor(initial?: string);
  get text(): string;
  insert(index: number, s: string): void;
  remove(index: number, count: number): void;
  undo(): boolean;
  redo(): boolean;
}`,
  prompt: `Implement the class \`TextBuffer\`, an editable string with undo and redo. The constructor
takes the initial text (default \`''\`); the initial text cannot be undone. Indexes count
UTF-16 code units.

- \`text\` returns the current text.
- \`insert(index, s)\` inserts \`s\` before position \`index\`. It throws a \`RangeError\`
  unless \`index\` is an integer with \`0 <= index <= text.length\`.
- \`remove(index, count)\` deletes \`count\` characters starting at \`index\`. It throws a
  \`RangeError\` unless both are integers with \`count >= 0\`, \`index >= 0\` and
  \`index + count <= text.length\`.
- An insert of \`''\` or a remove with \`count\` 0 is a no-op: once its arguments are valid
  it changes nothing at all (no text, no history, no effect on the rules below). A call
  that throws also changes nothing.
- Every other insert or remove is an edit. Each edit creates one undo step, except that an
  insert is merged into the previous undo step when all of these hold: the previous call
  that changed anything was also an insert, and the new insert starts exactly where the
  text of that insert ended (\`index === previousIndex + previousText.length\`). So typing
  \`a\`, \`b\`, \`c\` at positions 0, 1, 2 is a single undo step. Removes are never merged.
- \`undo()\` reverts the most recent undo step and returns \`true\`; with no step left it
  returns \`false\` and changes nothing.
- \`redo()\` re-applies the most recently undone step and returns \`true\`; with nothing to
  redo it returns \`false\` and changes nothing.
- Every edit discards all steps that could still be redone.
- A successful \`undo()\` or \`redo()\` counts as a change, so an insert right after one
  always starts a new undo step.`,
};

type Buffer_ = {
  readonly text: string;
  insert(index: number, s: string): void;
  remove(index: number, count: number): void;
  undo(): boolean;
  redo(): boolean;
};

/** Snapshot-based oracle: history holds the text before each undo step. */
class Model {
  text: string;
  undoStack: string[] = [];
  redoStack: string[] = [];
  chainEnd: number | undefined = undefined;

  constructor(text: string) {
    this.text = text;
  }

  insert(index: number, s: string): void {
    if (s === '') return;
    if (this.chainEnd !== index) this.undoStack.push(this.text);
    this.redoStack = [];
    this.text = this.text.slice(0, index) + s + this.text.slice(index);
    this.chainEnd = index + s.length;
  }

  remove(index: number, count: number): void {
    if (count === 0) return;
    this.undoStack.push(this.text);
    this.redoStack = [];
    this.text = this.text.slice(0, index) + this.text.slice(index + count);
    this.chainEnd = undefined;
  }

  undo(): boolean {
    const previous = this.undoStack.pop();
    if (previous === undefined) return false;
    this.redoStack.push(this.text);
    this.text = previous;
    this.chainEnd = undefined;
    return true;
  }

  redo(): boolean {
    const following = this.redoStack.pop();
    if (following === undefined) return false;
    this.undoStack.push(this.text);
    this.text = following;
    this.chainEnd = undefined;
    return true;
  }
}

function expectRangeError(run: () => void, label: string): void {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof RangeError, `${label}: expected a RangeError`);
    return;
  }
  assert.fail(`${label}: expected a RangeError`);
}

export function check(mod: CandidateModule): void {
  const TextBuffer = ctor<new (initial?: string) => Buffer_>(mod, 'TextBuffer');
  eq(new TextBuffer().text, '', 'default text');

  const b = new TextBuffer('xy');
  b.insert(0, 'a');
  b.insert(1, 'b');
  b.insert(2, 'c');
  eq(b.text, 'abcxy', 'typing');
  eq([b.undo(), b.text, b.undo()], [true, 'xy', false], 'typing is one step');
  eq([b.redo(), b.text, b.redo()], [true, 'abcxy', false], 'redo');
  b.insert(3, '-');
  eq([b.undo(), b.text], [true, 'abcxy'], 'insert after redo is a new step');
  b.remove(0, 1);
  eq([b.text, b.redo()], ['bcxy', false], 'an edit clears redo');
  eq([b.undo(), b.text, b.undo(), b.text], [true, 'abcxy', true, 'xy'], 'undo chain');

  const c = new TextBuffer('hello');
  c.insert(5, ' ');
  c.insert(6, '');
  c.remove(2, 0);
  c.insert(6, 'w');
  eq([c.text, c.undo(), c.text], ['hello w', true, 'hello'], 'no-ops do not break merging');
  c.insert(0, '>');
  c.insert(0, '>');
  eq([c.text, c.undo(), c.text], ['>>hello', true, '>hello'], 'not adjacent: separate steps');
  c.remove(0, 1);
  c.remove(0, 2);
  eq([c.text, c.undo(), c.text], ['llo', true, 'hello'], 'removes are separate steps');
  c.insert(5, '!');
  c.undo();
  c.redo();
  c.insert(6, '?');
  eq([c.text, c.undo(), c.text], ['hello!?', true, 'hello!'], 'redo breaks merging');

  const d = new TextBuffer('abc');
  expectRangeError(() => d.insert(4, 'x'), 'insert past end');
  expectRangeError(() => d.insert(-1, 'x'), 'insert before start');
  expectRangeError(() => d.insert(1.5, 'x'), 'fractional index');
  expectRangeError(() => d.remove(2, 2), 'remove past end');
  expectRangeError(() => d.remove(0, -1), 'negative count');
  eq([d.text, d.undo()], ['abc', false], 'failed calls change nothing');

  const next = rng(5150);
  const subject = new TextBuffer('seed');
  const model = new Model('seed');
  for (let step = 0; step < 4000; step += 1) {
    const op = randInt(next, 0, 9);
    const length = model.text.length;
    if (op < 4) {
      const atChain = model.chainEnd !== undefined && randInt(next, 0, 1) === 0;
      const index = atChain ? (model.chainEnd ?? 0) : randInt(next, 0, length);
      const s = 'pqrs'.slice(0, randInt(next, 0, 3));
      subject.insert(index, s);
      model.insert(index, s);
    } else if (op < 6) {
      const index = randInt(next, 0, length);
      const count = randInt(next, 0, Math.min(3, length - index));
      subject.remove(index, count);
      model.remove(index, count);
    } else if (op < 8) {
      eq(subject.undo(), model.undo(), `undo at step ${step}`);
    } else {
      eq(subject.redo(), model.redo(), `redo at step ${step}`);
    }
    eq(subject.text, model.text, `text at step ${step}`);
  }
}
