// Near miss: the closing quote is the first `"` not preceded by a backslash, so an escaped
// backslash right before the closing quote swallows it.
const KEY = /^[A-Za-z0-9_.-]+$/;

export function parseLogLine(line: string): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  let i = 0;
  const n = line.length;
  while (i < n) {
    if (line[i] === ' ') {
      i += 1;
      continue;
    }
    let j = i;
    while (j < n && line[j] !== ' ' && line[j] !== '=') j += 1;
    const key = line.slice(i, j);
    if (!KEY.test(key)) throw new Error(`invalid key at ${i}`);
    if (j >= n || line[j] === ' ') {
      out[key] = true;
      i = j;
      continue;
    }
    j += 1;
    if (line[j] === '"') {
      let end = j + 1;
      while (end < n && !(line[end] === '"' && line[end - 1] !== '\\')) end += 1;
      if (end >= n) throw new Error(`unterminated quote for ${key}`);
      const raw = line.slice(j + 1, end);
      const value = raw.replace(/\\(.)/g, (_m, c: string) => {
        if (c === '"' || c === '\\') return c;
        if (c === 'n') return '\n';
        throw new Error(`bad escape in ${key}`);
      });
      const k = end + 1;
      if (k < n && line[k] !== ' ') throw new Error(`text after closing quote at ${k}`);
      out[key] = value;
      i = k;
      continue;
    }
    let k = j;
    while (k < n && line[k] !== ' ') k += 1;
    const value = line.slice(j, k);
    if (value.includes('"') || value.includes('=')) throw new Error(`bad value for ${key}`);
    out[key] = value;
    i = k;
  }
  return out;
}
