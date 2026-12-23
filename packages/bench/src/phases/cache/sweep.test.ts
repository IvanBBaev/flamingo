import { describe, expect, it } from 'vitest';
import { fakeSweepTools } from './fakes.ts';
import {
  BallastSweepError,
  ballastRunDir,
  findOrphans,
  namesFile,
  parseProcessList,
  sweepOrphanedBallast,
  type SweepTools,
} from './sweep.ts';

const RUN = '/h/.memfit/run';
const filler = (name: string): string => `${RUN}/${name}`;

type Behaviour = 'term' | 'kill' | 'never';

/**
 * A fake machine: files of the run directory and a process table. A process leaves the table
 * on SIGTERM (`term`), only on SIGKILL (`kill`), or never (`never`).
 */
function machine(
  files: Record<string, number>,
  processes: { pid: number; command: string; ends?: Behaviour }[],
  overrides: Partial<SweepTools> = {},
) {
  const table = new Map(processes.map((p) => [p.pid, p]));
  const present = new Map(Object.entries(files));
  const signals: [number, NodeJS.Signals][] = [];
  const warnings: string[] = [];
  let clock = 0;
  const tools = fakeSweepTools({
    listFiles: async (dir) =>
      dir === RUN ? [...present].map(([name, bytes]) => ({ name, bytes })) : [],
    listProcesses: async () => [...table.values()].map(({ pid, command }) => ({ pid, command })),
    kill: (pid, signal) => {
      signals.push([pid, signal]);
      const p = table.get(pid);
      if (p === undefined) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      const ends = p.ends ?? 'term';
      if (ends === 'term' || (ends === 'kill' && signal === 'SIGKILL')) table.delete(pid);
    },
    removeFile: async (path) => {
      present.delete(path.slice(RUN.length + 1));
    },
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    warn: (message) => warnings.push(message),
    graceMs: 50,
    killWaitMs: 50,
    pollMs: 10,
    ...overrides,
  });
  return { tools, table, present, signals, warnings };
}

describe('orphaned ballast sweep', () => {
  it('lives in the run directory beside bench.lock', () => {
    expect(ballastRunDir('/h/.memfit/bench.lock')).toBe(RUN);
  });

  it('AC2: ends the process, removes its file and warns with the count and the bytes', async () => {
    const m = machine({ 'ballast-10-1.gguf': 2 * 2 ** 30 }, [
      { pid: 11, command: `/opt/homebrew/bin/vmtouch -l -m 1024G ${filler('ballast-10-1.gguf')}` },
      { pid: 12, command: 'node unrelated.js' },
    ]);
    const result = await sweepOrphanedBallast(RUN, m.tools);
    expect(result).toEqual({
      removed: [filler('ballast-10-1.gguf')],
      bytesFreed: 2 * 2 ** 30,
      ended: [11],
    });
    expect(m.signals).toEqual([[11, 'SIGTERM']]);
    expect(m.present.size).toBe(0);
    expect(m.table.has(12)).toBe(true);
    expect(m.warnings).toEqual([
      'removed 1 orphaned ballast file (2.00 GiB freed, 2147483648 bytes) and ended its process PID 11',
    ]);
  });

  it('AC2: escalates to SIGKILL after the grace period', async () => {
    const m = machine({ 'ballast-10-1.gguf': 10 }, [
      {
        pid: 11,
        command: `llama-server --model ${filler('ballast-10-1.gguf')} --mlock`,
        ends: 'kill',
      },
    ]);
    await sweepOrphanedBallast(RUN, m.tools);
    expect(m.signals).toEqual([
      [11, 'SIGTERM'],
      [11, 'SIGKILL'],
    ]);
    expect(m.present.size).toBe(0);
  });

  it('AC2: removes a file that no process names', async () => {
    const m = machine({ 'ballast-10-1.gguf': 4096, 'notes.txt': 1 }, []);
    const result = await sweepOrphanedBallast(RUN, m.tools);
    expect(result.removed).toEqual([filler('ballast-10-1.gguf')]);
    expect(m.signals).toEqual([]);
    expect([...m.present.keys()]).toEqual(['notes.txt']);
    expect(m.warnings).toEqual(['removed 1 orphaned ballast file (0.00 GiB freed, 4096 bytes)']);
  });

  it('AC2: a process that refuses to end stops the run, names its PID and keeps its file', async () => {
    const m = machine({ 'ballast-10-1.gguf': 10, 'ballast-20-1.gguf': 20 }, [
      { pid: 11, command: `vmtouch -l ${filler('ballast-10-1.gguf')}`, ends: 'never' },
      { pid: 21, command: `vmtouch -l ${filler('ballast-20-1.gguf')}` },
    ]);
    const error = await sweepOrphanedBallast(RUN, m.tools).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BallastSweepError);
    expect((error as BallastSweepError).pids).toEqual([11]);
    expect((error as BallastSweepError).message).toContain('PID 11');
    expect((error as BallastSweepError).message).toContain(filler('ballast-10-1.gguf'));
    expect([...m.present.keys()]).toEqual(['ballast-10-1.gguf']);
    expect(m.signals).toEqual([
      [11, 'SIGTERM'],
      [21, 'SIGTERM'],
      [11, 'SIGKILL'],
    ]);
    expect(m.warnings).toEqual([expect.stringContaining('ended its process PID 21')]);
  });

  it('AC2: never signals PID 0, PID 1 or the bench itself', async () => {
    const name = 'ballast-10-1.gguf';
    const m = machine({ [name]: 10 }, [
      { pid: 0, command: `kernel_task ${filler(name)}`, ends: 'never' },
      { pid: 1, command: `launchd ${filler(name)}`, ends: 'never' },
      { pid: 4242, command: `memfit bench ${filler(name)}`, ends: 'never' },
    ]);
    const result = await sweepOrphanedBallast(RUN, m.tools);
    expect(m.signals).toEqual([]);
    expect(result).toEqual({ removed: [filler(name)], bytesFreed: 10, ended: [] });
  });

  it('never signals a process whose command line does not name a filler', async () => {
    const name = 'ballast-10-1.gguf';
    const m = machine({ [name]: 10 }, [
      { pid: 31, command: `vmtouch -l ${filler(name)}.bak` },
      { pid: 32, command: `vmtouch -l /elsewhere/${name}` },
      { pid: 33, command: `cat ${filler('ballast-10-10.gguf')}` },
    ]);
    await sweepOrphanedBallast(RUN, m.tools);
    expect(m.signals).toEqual([]);
  });

  it('lists orphans without changing anything', async () => {
    const m = machine({ 'ballast-10-1.gguf': 10 }, [
      { pid: 11, command: `vmtouch -l ${filler('ballast-10-1.gguf')}` },
    ]);
    expect(await findOrphans(RUN, m.tools)).toEqual([
      { path: filler('ballast-10-1.gguf'), bytes: 10, pids: [11] },
    ]);
    expect(m.signals).toEqual([]);
    expect(m.present.size).toBe(1);
  });

  it('does not list processes when there is no filler', async () => {
    const tools = fakeSweepTools({
      listProcesses: () => Promise.reject(new Error('unexpected ps')),
    });
    expect(await sweepOrphanedBallast(RUN, tools)).toEqual({
      removed: [],
      bytesFreed: 0,
      ended: [],
    });
  });

  it('matches a filler only as a whole argument', () => {
    const path = filler('ballast-1-1.gguf');
    expect(namesFile(`vmtouch -l ${path}`, path)).toBe(true);
    expect(namesFile(`server --model=${path} --mlock`, path)).toBe(true);
    expect(namesFile(path, path)).toBe(true);
    expect(namesFile(`vmtouch -l ${path}x`, path)).toBe(false);
    expect(namesFile(`vmtouch -l /x${path}`, path)).toBe(false);
  });

  it('parses the ps process list', () => {
    expect(parseProcessList('  1 /sbin/launchd\n 512 vmtouch -l /a b.gguf\nbad\n')).toEqual([
      { pid: 1, command: '/sbin/launchd' },
      { pid: 512, command: 'vmtouch -l /a b.gguf' },
    ]);
  });
});
