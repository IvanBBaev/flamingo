// Near miss: the leftover spaces go to the leftmost gaps instead of the rightmost.
function layout(words: string[], width: number): string[] {
  const lines: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const word of words) {
    if (current.length > 0 && length + 1 + word.length <= width) {
      current.push(word);
      length += 1 + word.length;
    } else {
      if (current.length > 0) lines.push(current);
      current = [word];
      length = word.length;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines.map((line, index) => {
    if (index === lines.length - 1 || line.length === 1) return line.join(' ');
    const gaps = line.length - 1;
    const spaces = width - line.reduce((sum, word) => sum + word.length, 0);
    const base = Math.floor(spaces / gaps);
    const extra = spaces % gaps;
    let out = line[0] ?? '';
    for (let gap = 0; gap < gaps; gap += 1) {
      const wide = gap < extra;
      out += ' '.repeat(base + (wide ? 1 : 0)) + (line[gap + 1] ?? '');
    }
    return out;
  });
}

export function justify(text: string, width: number): string[] {
  if (!Number.isInteger(width) || width < 1) throw new RangeError('width must be >= 1');
  const paragraphs: string[][] = [];
  let words: string[] = [];
  for (const line of text.split('\n')) {
    const found = line.split(/[ \t]+/).filter((word) => word !== '');
    if (found.length === 0) {
      if (words.length > 0) paragraphs.push(words);
      words = [];
    } else {
      words.push(...found);
    }
  }
  if (words.length > 0) paragraphs.push(words);
  const out: string[] = [];
  paragraphs.forEach((paragraph, index) => {
    if (index > 0) out.push('');
    out.push(...layout(paragraph, width));
  });
  return out;
}
