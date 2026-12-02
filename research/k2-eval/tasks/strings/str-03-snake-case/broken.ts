// Near miss: only lower-to-upper transitions split, so an acronym swallows the next word.
const isUpper = (c: string | undefined): boolean => c !== undefined && c >= 'A' && c <= 'Z';
const isLower = (c: string | undefined): boolean => c !== undefined && c >= 'a' && c <= 'z';
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';

export function toSnakeCase(identifier: string): string {
  const words: string[] = [];
  for (const run of identifier.split(/[^A-Za-z0-9]+/)) {
    let word = '';
    for (let i = 0; i < run.length; i += 1) {
      const p = run[i - 1];
      const c = run[i];
      if (i > 0 && (isLower(p) || isDigit(p)) && isUpper(c)) {
        words.push(word);
        word = '';
      }
      word += c ?? '';
    }
    words.push(word);
  }
  return words
    .filter((w) => w !== '')
    .map((w) => w.toLowerCase())
    .join('_');
}
