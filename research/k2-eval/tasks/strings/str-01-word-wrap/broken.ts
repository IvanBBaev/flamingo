// Near miss: a line may only reach width - 1 characters (strict comparison).
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    if (word.length > width) {
      if (current !== '') lines.push(current);
      current = '';
      let rest = word;
      while (rest.length > width) {
        lines.push(rest.slice(0, width));
        rest = rest.slice(width);
      }
      lines.push(rest);
      continue;
    }
    if (current === '') current = word;
    else if (current.length + 1 + word.length < width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current !== '') lines.push(current);
  return lines;
}
