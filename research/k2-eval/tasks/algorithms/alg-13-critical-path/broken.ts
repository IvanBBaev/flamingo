// Near miss: walking back follows the dependency with the longest duration, not the latest finish.
export type Step = {
  readonly id: string;
  readonly duration: number;
  readonly after: readonly string[];
};

export function criticalPath(steps: readonly Step[]): { total: number; path: string[] } {
  const byId = new Map<string, Step>();
  for (const step of steps) {
    if (byId.has(step.id)) throw new Error(`duplicate step id: ${step.id}`);
    byId.set(step.id, step);
  }
  for (const step of steps) {
    for (const dep of step.after) {
      if (!byId.has(dep)) throw new Error(`unknown step: ${dep}`);
    }
  }
  const waiting = new Map<string, number>();
  const users = new Map<string, string[]>();
  for (const step of steps) {
    const deps = new Set(step.after);
    waiting.set(step.id, deps.size);
    for (const dep of deps) {
      const list = users.get(dep);
      if (list === undefined) users.set(dep, [step.id]);
      else list.push(step.id);
    }
  }
  const finish = new Map<string, number>();
  const queue = steps.filter((s) => s.after.length === 0).map((s) => s.id);
  for (let k = 0; k < queue.length; k += 1) {
    const step = byId.get(queue[k] as string) as Step;
    const start = Math.max(0, ...step.after.map((d) => finish.get(d) as number));
    finish.set(step.id, start + step.duration);
    for (const user of users.get(step.id) ?? []) {
      const left = (waiting.get(user) as number) - 1;
      waiting.set(user, left);
      if (left === 0) queue.push(user);
    }
  }
  if (finish.size !== steps.length) throw new Error('cycle between steps');

  const later = (x: string, y: string): boolean => {
    const fx = finish.get(x) as number;
    const fy = finish.get(y) as number;
    return fx > fy || (fx === fy && x < y);
  };
  const longer = (x: string, y: string): boolean => {
    const dx = (byId.get(x) as Step).duration;
    const dy = (byId.get(y) as Step).duration;
    return dx > dy || (dx === dy && x < y);
  };
  let current: string | undefined;
  for (const step of steps) if (current === undefined || later(step.id, current)) current = step.id;
  if (current === undefined) return { total: 0, path: [] };
  const total = finish.get(current) as number;
  const path = [current];
  for (let deps = (byId.get(current) as Step).after; deps.length > 0;) {
    let pick = deps[0] as string;
    for (const dep of deps) if (longer(dep, pick)) pick = dep;
    path.unshift(pick);
    deps = (byId.get(pick) as Step).after;
  }
  return { total, path };
}
