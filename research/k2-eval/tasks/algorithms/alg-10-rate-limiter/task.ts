import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-10-rate-limiter',
  title: 'Sliding-window rate limiter decisions',
  category: 'algorithms',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['admit'],
  signature:
    'export function admit(timestamps: readonly number[], limit: number, windowMs: number): boolean[];',
  prompt: `Implement \`admit(timestamps, limit, windowMs)\`, which replays an API gateway's
sliding-window rate limiter over a recorded request log.

- \`timestamps\` are request times in milliseconds, sorted ascending (repeats allowed).
  \`limit\` and \`windowMs\` are positive integers.
- Process requests in order. A request at time \`t\` is accepted when the number of
  previously ACCEPTED requests with a time in the half-open window \`(t - windowMs, t]\` is
  less than \`limit\`; otherwise it is rejected. Rejected requests never count toward the
  limit.
- Return one boolean per request (\`true\` = accepted), in input order.`,
};

type Admit = (timestamps: readonly number[], limit: number, windowMs: number) => boolean[];

function oracle(ts: readonly number[], limit: number, windowMs: number): boolean[] {
  const accepted: number[] = [];
  return ts.map((t) => {
    const inWindow = accepted.filter((a) => a > t - windowMs && a <= t).length;
    if (inWindow >= limit) return false;
    accepted.push(t);
    return true;
  });
}

export function check(mod: CandidateModule): void {
  const admit = fn<Admit>(mod, 'admit');
  eq(
    admit([0, 1, 2, 9, 10, 11], 2, 10),
    [true, true, false, false, true, true],
    'rejected requests do not count',
  );
  eq(admit([5, 5, 5, 15], 2, 10), [true, true, false, true], 'window start is exclusive');
  eq(admit([], 3, 100), [], 'empty log');
  eq(admit([0, 1000, 2000], 1, 1000), [true, true, true], 'one per window');
  const next = rng(1010);
  for (let round = 0; round < 40; round += 1) {
    const ts: number[] = [];
    let t = 0;
    const n = randInt(next, 0, 60);
    for (let i = 0; i < n; i += 1) {
      t += randInt(next, 0, 4);
      ts.push(t);
    }
    const limit = randInt(next, 1, 4);
    const windowMs = randInt(next, 1, 12);
    eq(admit(ts, limit, windowMs), oracle(ts, limit, windowMs), `random log ${round}`);
  }
}
