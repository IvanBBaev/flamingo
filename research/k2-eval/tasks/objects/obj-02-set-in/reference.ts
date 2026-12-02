export function setIn(root: unknown, path: readonly (string | number)[], value: unknown): unknown {
  if (path.length === 0) return value;
  const [step, ...rest] = path;
  if (step === undefined) return value;
  let current = root;
  if (current === undefined) current = typeof step === 'number' ? [] : {};
  if (current === null || typeof current !== 'object') {
    throw new Error(`cannot step into ${String(current)} at ${String(step)}`);
  }
  if (Array.isArray(current)) {
    if (typeof step !== 'number') throw new Error(`string step ${step} on an array`);
    const copy: unknown[] = current.slice();
    copy[step] = setIn(copy[step], rest, value);
    return copy;
  }
  if (typeof step === 'number') throw new Error(`number step ${step} on an object`);
  const copy: Record<string, unknown> = { ...(current as Record<string, unknown>) };
  copy[step] = setIn(copy[step], rest, value);
  return copy;
}
