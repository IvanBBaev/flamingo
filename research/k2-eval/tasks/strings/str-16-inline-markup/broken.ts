// Near miss: elements still open at the end are closed instead of turned back into text.
type Kind = 'strong' | 'em' | 'del';
type Frame = { kind: Kind | null; marker: string; parts: string[] };

const ESCAPABLE = new Set(['\\', '*', '~', '`']);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderInline(source: string): string {
  const stack: Frame[] = [{ kind: null, marker: '', parts: [] }];
  const top = (): Frame => stack[stack.length - 1] ?? { kind: null, marker: '', parts: [] };
  const text = (value: string): void => {
    top().parts.push(escapeHtml(value));
  };
  const marker = (kind: Kind, value: string): void => {
    if (top().kind === kind) {
      const frame = stack.pop();
      top().parts.push(`<${kind}>${frame?.parts.join('') ?? ''}</${kind}>`);
    } else if (stack.some((frame) => frame.kind === kind)) {
      text(value);
    } else {
      stack.push({ kind, marker: value, parts: [] });
    }
  };
  let i = 0;
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (c === '\\') {
      if (ESCAPABLE.has(next)) {
        text(next);
        i += 2;
      } else {
        text(c);
        i += 1;
      }
    } else if (c === '`') {
      const close = source.indexOf('`', i + 1);
      if (close === -1) {
        text(c);
        i += 1;
      } else {
        top().parts.push(`<code>${escapeHtml(source.slice(i + 1, close))}</code>`);
        i = close + 1;
      }
    } else if (c === '*' && next === '*') {
      marker('strong', '**');
      i += 2;
    } else if (c === '*') {
      marker('em', '*');
      i += 1;
    } else if (c === '~' && next === '~') {
      marker('del', '~~');
      i += 2;
    } else {
      text(c);
      i += 1;
    }
  }
  while (stack.length > 1) {
    const frame = stack.pop();
    const kind = frame?.kind ?? 'em';
    top().parts.push(`<${kind}>${frame?.parts.join('') ?? ''}</${kind}>`);
  }
  return top().parts.join('');
}
