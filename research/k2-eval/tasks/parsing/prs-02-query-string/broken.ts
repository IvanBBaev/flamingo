// Near miss: percent-decodes before replacing '+', so an encoded plus (%2B) becomes a space.
const decode = (text: string): string => decodeURIComponent(text).replace(/\+/g, ' ');

export function parseQuery(query: string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const body = query.startsWith('?') ? query.slice(1) : query;
  for (const segment of body.split('&')) {
    if (segment === '') continue;
    const at = segment.indexOf('=');
    const key = decode(at === -1 ? segment : segment.slice(0, at));
    const value = at === -1 ? '' : decode(segment.slice(at + 1));
    (result[key] ??= []).push(value);
  }
  return result;
}
