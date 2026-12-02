// Near miss: remove prunes the path back up to the nearest word end without checking whether a
// node still has children, so longer words that share the removed word's path disappear.
type TrieNode = { end: boolean; children: Map<string, TrieNode> };

const node = (): TrieNode => ({ end: false, children: new Map() });

export class Trie {
  readonly #root = node();
  #size = 0;

  get size(): number {
    return this.#size;
  }

  insert(word: string): boolean {
    let current = this.#root;
    for (const ch of word.split('')) {
      let child = current.children.get(ch);
      if (child === undefined) {
        child = node();
        current.children.set(ch, child);
      }
      current = child;
    }
    if (current.end) return false;
    current.end = true;
    this.#size += 1;
    return true;
  }

  #find(word: string): TrieNode | undefined {
    let current: TrieNode | undefined = this.#root;
    for (const ch of word.split('')) {
      current = current.children.get(ch);
      if (current === undefined) return undefined;
    }
    return current;
  }

  has(word: string): boolean {
    return this.#find(word)?.end === true;
  }

  remove(word: string): boolean {
    const path: TrieNode[] = [this.#root];
    const chars = word.split('');
    for (const ch of chars) {
      const child = path[path.length - 1]?.children.get(ch);
      if (child === undefined) return false;
      path.push(child);
    }
    const last = path[path.length - 1];
    if (last === undefined || !last.end) return false;
    last.end = false;
    this.#size -= 1;
    for (let i = chars.length; i > 0; i -= 1) {
      const current = path[i];
      const parent = path[i - 1];
      if (current === undefined || parent === undefined) break;
      if (current.end) break;
      parent.children.delete(chars[i - 1] ?? '');
    }
    return true;
  }

  withPrefix(prefix: string): string[] {
    const start = this.#find(prefix);
    const out: string[] = [];
    const walk = (n: TrieNode, acc: string): void => {
      if (n.end) out.push(acc);
      for (const [ch, child] of n.children) walk(child, acc + ch);
    };
    if (start !== undefined) walk(start, prefix);
    return out.sort();
  }
}
