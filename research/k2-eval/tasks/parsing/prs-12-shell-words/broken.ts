// Near miss: a word is emitted only when its text is non-empty, so `''` and `""` vanish.
const SPACE = new Set([' ', '\t', '\n']);

export function splitWords(line: string): string[] {
  const words: string[] = [];
  let word = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i] ?? '';
    if (SPACE.has(ch)) {
      if (word !== '') words.push(word);
      word = '';
      i += 1;
      continue;
    }
    if (ch === '\\') {
      if (i + 1 >= line.length) throw new Error('trailing backslash');
      word += line[i + 1] ?? '';
      i += 2;
    } else if (ch === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) throw new Error(`unterminated single quote at ${i}`);
      word += line.slice(i + 1, end);
      i = end + 1;
    } else if (ch === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= line.length) throw new Error(`unterminated double quote at ${i}`);
        const c = line[j] ?? '';
        if (c === '"') break;
        const n = line[j + 1];
        if (c === '\\' && (n === '"' || n === '\\')) {
          word += n;
          j += 2;
        } else {
          word += c;
          j += 1;
        }
      }
      i = j + 1;
    } else {
      word += ch;
      i += 1;
    }
  }
  if (word !== '') words.push(word);
  return words;
}
