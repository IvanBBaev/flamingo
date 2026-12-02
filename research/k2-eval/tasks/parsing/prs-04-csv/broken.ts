// Near miss: a line break at the very end of the input starts one more, empty record.
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  if (text === '') return records;
  let record: string[] = [];
  let i = 0;
  for (;;) {
    let field = '';
    if (text[i] === '"') {
      i += 1;
      for (;;) {
        if (i >= text.length) throw new Error('unterminated quoted field');
        const ch = text[i];
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        field += ch;
        i += 1;
      }
      const next = text[i];
      if (next !== undefined && next !== ',' && next !== '\n' && !text.startsWith('\r\n', i)) {
        throw new Error(`unexpected character after quoted field at ${i}`);
      }
    } else {
      while (
        i < text.length &&
        text[i] !== ',' &&
        text[i] !== '\n' &&
        !text.startsWith('\r\n', i)
      ) {
        field += text[i];
        i += 1;
      }
    }
    record.push(field);
    if (i >= text.length) {
      records.push(record);
      return records;
    }
    if (text[i] === ',') {
      i += 1;
      continue;
    }
    i += text[i] === '\r' ? 2 : 1;
    records.push(record);
    record = [];
  }
}
