// Near miss: remove does not discard the redo steps, so redo after a remove re-applies a
// stale step.
type Step = { kind: 'insert' | 'remove'; index: number; text: string };

export class TextBuffer {
  #text: string;
  #undo: Step[] = [];
  #redo: Step[] = [];
  #mergeable = false;

  constructor(initial = '') {
    this.#text = initial;
  }

  get text(): string {
    return this.#text;
  }

  #apply(step: Step, forward: boolean): void {
    const inserting = (step.kind === 'insert') === forward;
    const t = this.#text;
    this.#text = inserting
      ? t.slice(0, step.index) + step.text + t.slice(step.index)
      : t.slice(0, step.index) + t.slice(step.index + step.text.length);
  }

  insert(index: number, s: string): void {
    if (!Number.isInteger(index) || index < 0 || index > this.#text.length) {
      throw new RangeError(`index out of range: ${index}`);
    }
    if (s === '') return;
    const top = this.#undo[this.#undo.length - 1];
    if (this.#mergeable && top !== undefined && top.index + top.text.length === index) {
      top.text += s;
    } else {
      this.#undo.push({ kind: 'insert', index, text: s });
    }
    this.#redo = [];
    this.#text = this.#text.slice(0, index) + s + this.#text.slice(index);
    this.#mergeable = true;
  }

  remove(index: number, count: number): void {
    if (
      !Number.isInteger(index) ||
      !Number.isInteger(count) ||
      index < 0 ||
      count < 0 ||
      index + count > this.#text.length
    ) {
      throw new RangeError(`range out of bounds: ${index}+${count}`);
    }
    if (count === 0) return;
    const step: Step = { kind: 'remove', index, text: this.#text.slice(index, index + count) };
    this.#undo.push(step);
    this.#apply(step, true);
    this.#mergeable = false;
  }

  undo(): boolean {
    const step = this.#undo.pop();
    if (step === undefined) return false;
    this.#apply(step, false);
    this.#redo.push(step);
    this.#mergeable = false;
    return true;
  }

  redo(): boolean {
    const step = this.#redo.pop();
    if (step === undefined) return false;
    this.#apply(step, true);
    this.#undo.push(step);
    this.#mergeable = false;
    return true;
  }
}
