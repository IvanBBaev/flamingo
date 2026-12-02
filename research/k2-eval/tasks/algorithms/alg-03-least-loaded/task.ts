import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-03-least-loaded',
  title: 'Assign jobs to the least-loaded worker',
  category: 'algorithms',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['assignJobs'],
  signature: 'export function assignJobs(durations: readonly number[], workers: number): number[];',
  prompt: `Implement \`assignJobs(durations, workers)\` for a simple build-farm scheduler.

- There are \`workers\` workers (a positive integer), numbered \`0 .. workers - 1\`, each with a
  total load that starts at 0.
- Process the jobs in array order. Each job goes to the worker whose current total load is
  the smallest; if several workers share that smallest load, choose the one with the lowest
  number. Then add the job's duration (a non-negative number) to that worker's load.
- Return an array with the chosen worker number for each job, in job order.`,
};

type AssignJobs = (durations: readonly number[], workers: number) => number[];

function oracle(durations: readonly number[], workers: number): number[] {
  const load = new Array<number>(workers).fill(0);
  return durations.map((d) => {
    const w = load.indexOf(Math.min(...load));
    load[w] = (load[w] as number) + d;
    return w;
  });
}

export function check(mod: CandidateModule): void {
  const assignJobs = fn<AssignJobs>(mod, 'assignJobs');
  eq(assignJobs([5, 3, 3, 2, 4], 2), [0, 1, 1, 0, 1], 'two workers');
  eq(assignJobs([1, 1, 1, 1], 3), [0, 1, 2, 0], 'round robin on equal jobs');
  eq(assignJobs([0, 0, 0], 2), [0, 0, 0], 'zero-length jobs keep the lowest worker');
  eq(assignJobs([], 4), [], 'no jobs');
  eq(assignJobs([9, 2, 2], 1), [0, 0, 0], 'single worker');
  const next = rng(5150);
  for (let round = 0; round < 40; round += 1) {
    const workers = randInt(next, 1, 6);
    const jobs: number[] = [];
    const n = randInt(next, 0, 30);
    for (let i = 0; i < n; i += 1) jobs.push(randInt(next, 0, 6));
    eq(assignJobs(jobs, workers), oracle(jobs, workers), `random farm ${round}`);
  }
}
