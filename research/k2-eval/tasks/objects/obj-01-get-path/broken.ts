// Near miss: falsy results (0, '', false, null) are turned into undefined.
const STEP = /^(?:\.?([^.[\]]+)|\[(\d+)\])/;

function parse(path: string): string[] {
  const steps: string[] = [];
  let rest = path;
  while (rest !== '') {
    const m = STEP.exec(rest);
    if (m === null) throw new Error(`invalid path: ${path}`);
    const isKey = m[1] !== undefined;
    const dotted = m[0].startsWith('.');
    if (isKey && dotted === (steps.length === 0)) throw new Error(`invalid path: ${path}`);
    steps.push(m[1] ?? m[2] ?? '');
    rest = rest.slice(m[0].length);
  }
  return steps;
}

export function getPath(value: unknown, path: string): unknown {
  let current = value;
  for (const step of parse(path)) {
    if (
      current === null ||
      typeof current !== 'object' ||
      !Object.prototype.hasOwnProperty.call(current, step)
    ) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[step];
  }
  return current || undefined;
}
