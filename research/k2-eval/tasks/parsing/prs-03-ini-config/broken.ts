// Near miss: splits an entry at its last '=' instead of its first.
export function parseConfig(text: string): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  let section = '';
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/\r$/, '').replace(/^[ \t]+|[ \t]+$/g, '');
    const fail = (): never => {
      throw new Error(`line ${index + 1}: cannot parse ${JSON.stringify(raw)}`);
    };
    if (line === '' || line.startsWith('#') || line.startsWith(';')) return;
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).trim();
      if (section === '') fail();
      result[section] ??= {};
      return;
    }
    const at = line.lastIndexOf('=');
    if (at === -1) fail();
    const key = line.slice(0, at).trim();
    if (key === '') fail();
    (result[section] ??= {})[key] = line.slice(at + 1).trim();
  });
  return result;
}
