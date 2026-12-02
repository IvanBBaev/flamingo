// Near miss: a tab always adds tabSize columns instead of moving to the next tab stop.
export function dedent(text: string, tabSize: number): string {
  if (!Number.isInteger(tabSize) || tabSize < 1) throw new RangeError('tabSize must be >= 1');
  const lines = text.split('\n').map((line) => {
    const content = line.replace(/^[ \t]+/, '');
    if (content === '') return null;
    let column = 0;
    for (const ch of line.slice(0, line.length - content.length)) {
      column += ch === '\t' ? tabSize : 1;
    }
    return { column, content };
  });
  const indents = lines.flatMap((line) => (line === null ? [] : [line.column]));
  if (indents.length === 0) return '';
  const common = Math.min(...indents);
  const out = lines.map((line) =>
    line === null ? '' : ' '.repeat(line.column - common) + line.content,
  );
  while (out[0] === '') out.shift();
  while (out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
