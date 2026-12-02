export function buildOrder(deps: Readonly<Record<string, readonly string[]>>): string[] {
  const pending = new Map<string, number>();
  const users = new Map<string, string[]>();
  const touch = (name: string): void => {
    if (!pending.has(name)) pending.set(name, 0);
    if (!users.has(name)) users.set(name, []);
  };
  for (const [name, list] of Object.entries(deps)) {
    touch(name);
    for (const dep of new Set(list)) {
      touch(dep);
      pending.set(name, (pending.get(name) as number) + 1);
      (users.get(dep) as string[]).push(name);
    }
  }
  const ready = [...pending].filter(([, count]) => count === 0).map(([name]) => name);
  const out: string[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    const name = ready.pop() as string;
    out.push(name);
    for (const user of users.get(name) as string[]) {
      const left = (pending.get(user) as number) - 1;
      pending.set(user, left);
      if (left === 0) ready.push(user);
    }
  }
  if (out.length !== pending.size) throw new Error('dependency cycle detected');
  return out;
}
