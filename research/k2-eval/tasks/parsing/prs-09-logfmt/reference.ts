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
      let value = '';
      let k = j + 1;
      let closed = false;
      while (k < n) {
        const ch = line[k];
        if (ch === '"') {
          closed = true;
          k += 1;
          break;
        }
        if (ch === '\\') {
          const next = line[k + 1];
          if (next === '"') value += '"';
          else if (next === '\\') value += '\\';
          else if (next === 'n') value += '\n';
          else throw new Error(`bad escape at ${k}`);
          k += 2;
          continue;
        }
        value += ch;
        k += 1;
      }
      if (!closed) throw new Error(`unterminated quote for ${key}`);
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
