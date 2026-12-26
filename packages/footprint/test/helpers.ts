import { readFileSync } from 'node:fs';
import type { RunCommand, RunResult, SamplerTools } from '../src/index.ts';

export function fixture(name: string): string {
  return readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
}

export const ok = (stdout: string): RunResult => ({ status: 'ok', stdout, detail: '' });
export const missing = (file: string): RunResult => ({
  status: 'missing',
  stdout: '',
  detail: `${file}: spawn ${file} ENOENT`,
});

export type Call = { readonly file: string; readonly args: readonly string[] };

/** Fake tools on a fake clock: `sleep` advances `now`, each `run` answers from `answer`. */
export function fakeTools(options: {
  readonly startMs: number;
  readonly answer: (file: string, args: readonly string[]) => RunResult;
  readonly executable?: (path: string) => boolean;
  readonly footprintJson?: string | null;
  /** Output of the purgeable reader; without it, one sample with `0B` for every process. */
  readonly topPurgeable?: (pids: readonly number[]) => RunResult;
}) {
  let clock = options.startMs;
  const calls: Call[] = [];
  const purgeableStarts: { pids: number[]; intervalMs: number }[] = [];
  const run: RunCommand = (file, args) => {
    calls.push({ file, args });
    return Promise.resolve(options.answer(file, args));
  };
  const tools: Partial<SamplerTools> = {
    run,
    canExecute: (path) => Promise.resolve(options.executable?.(path) ?? false),
    isAlive: () => true,
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    startFootprint: (path, pids, intervalMs) => {
      calls.push({
        file: path,
        args: ['--sample', String(intervalMs / 1000), ...pids.map(String)],
      });
      const json = options.footprintJson;
      return Promise.resolve({
        stop: () =>
          Promise.resolve(
            json === null || json === undefined
              ? { status: 'failed', stdout: '', detail: `${path}: no JSON output` }
              : ok(json),
          ),
      });
    },
    startTop: (_path, pids, intervalMs) => {
      purgeableStarts.push({ pids: [...pids], intervalMs });
      const table = `PID PURG\n${pids.map((pid) => `${pid} 0B\n`).join('')}`;
      return Promise.resolve({
        stop: () => Promise.resolve(options.topPurgeable?.(pids) ?? ok(table)),
      });
    },
  };
  return { tools, calls, purgeableStarts };
}

/** Answers the system polls from the recorded fixtures. */
export function systemAnswer(file: string, args: readonly string[]): RunResult | null {
  if (file === '/usr/sbin/sysctl' && args.includes('vm.swapusage')) {
    return ok('total = 11264.00M  used = 10406.81M  free = 857.19M  (encrypted)\n');
  }
  if (file === '/usr/sbin/sysctl' && args.includes('kern.memorystatus_vm_pressure_level')) {
    return ok('2\n');
  }
  if (file === '/usr/bin/vm_stat') return ok(fixture('vm_stat.txt'));
  return null;
}
