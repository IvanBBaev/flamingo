// Near miss: only the root is copied; nested containers on the path are mutated in place.
function assign(target: unknown, path: readonly (string | number)[], value: unknown): unknown {
  const [step, ...rest] = path;
  if (step === undefined) return value;
  let current = target;
  if (current === undefined) current = typeof step === 'number' ? [] : {};
  if (current === null || typeof current !== 'object') {
    throw new Error(`cannot step into ${String(current)} at ${String(step)}`);
  }
  if (Array.isArray(current) !== (typeof step === 'number')) {
    throw new Error(`step ${String(step)} does not fit the container`);
  }
  const box = current as Record<string | number, unknown>;
  box[step] = assign(box[step], rest, value);
  return current;
}

export function setIn(root: unknown, path: readonly (string | number)[], value: unknown): unknown {
  if (path.length === 0) return value;
  let copy: unknown = root;
  if (Array.isArray(root)) copy = root.slice();
  else if (root !== null && typeof root === 'object') copy = { ...root };
  return assign(copy, path, value);
}
