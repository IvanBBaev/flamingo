import { describe, expect, it, vi } from 'vitest';
import { probeHost } from '../hardware/index.ts';
import type { RunCommand, RunResult } from '../hardware/run.ts';
import { readOtherEngines } from './other-engines.ts';

const KIB_PER_GIB = 1024 ** 2;
const GIB = 1024 ** 3;
const PYTHON = '/opt/python/Python.app/Contents/MacOS/Python';
const ok = (stdout: string): RunResult => ({ status: 'ok', stdout, detail: '' });
const failed: RunResult = { status: 'failed', stdout: '', detail: 'exit 1' };

type Process = { gib: number; path: string; args?: string };

/** Answers both `ps` calls from invented processes; pids start at 100. */
function ps(processes: readonly Process[]) {
  return vi.fn<RunCommand>((file, args) => {
    expect(file).toBe('/bin/ps');
    if (args.includes('pid=,rss=,comm=')) {
      const rows = processes.map(
        ({ gib, path }, i) => `  ${100 + i} ${Math.round(gib * KIB_PER_GIB)} ${path}`,
      );
      return Promise.resolve(ok(['    1  20000 /sbin/launchd', ...rows, ''].join('\n')));
    }
    const pids = (args.at(-1) ?? '').split(',');
    const rows = processes.flatMap(({ path, args: rest = '' }, i) =>
      pids.includes(String(100 + i)) ? [`  ${100 + i} ${path} ${rest}`] : [],
    );
    return Promise.resolve(ok(['    1 /sbin/launchd', ...rows, ''].join('\n')));
  });
}

describe('readOtherEngines', () => {
  it('lists a 5 GiB ollama and leaves out one of 200 MiB', async () => {
    const run = ps([
      { gib: 200 / 1024, path: '/opt/homebrew/bin/ollama' },
      { gib: 5, path: '/opt/homebrew/bin/ollama' },
    ]);
    expect(await readOtherEngines(run)).toEqual([{ name: 'ollama', residentBytes: 5 * GIB }]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('counts only sizes above 1 GiB', async () => {
    expect(await readOtherEngines(ps([{ gib: 1, path: '/x/llama-server' }]))).toEqual([]);
  });

  it('finds each kind of program, largest first', async () => {
    const run = ps([
      { gib: 2, path: 'llama-server' },
      {
        gib: 6,
        path: '/Applications/LM Studio.app/Contents/Frameworks/LM Studio Helper.app/Contents/MacOS/LM Studio Helper',
      },
      { gib: 3, path: '/Users/someone/.lmstudio/.internal/utils/node' },
      { gib: 4, path: PYTHON, args: '-u -X dev -m mlx_lm.server --model m' },
      { gib: 5, path: '/v/bin/python3.12', args: '/v/bin/vllm serve m' },
    ]);
    expect(await readOtherEngines(run)).toEqual([
      { name: 'LM Studio', residentBytes: 6 * GIB },
      { name: 'vllm', residentBytes: 5 * GIB },
      { name: 'mlx_lm', residentBytes: 4 * GIB },
      { name: 'LM Studio', residentBytes: 3 * GIB },
      { name: 'llama-server', residentBytes: 2 * GIB },
    ]);
  });

  it('does not match a listed name in a later argument or in inline code', async () => {
    const run = ps([
      { gib: 4, path: PYTHON, args: 'train.py --backend mlx_lm' },
      { gib: 4, path: PYTHON, args: '-c import mlx_lm' },
      { gib: 4, path: PYTHON, args: '-m http.server mlx_lm' },
      { gib: 4, path: '/x/ollama-notes' },
      { gib: 4, path: '/x/editor' },
    ]);
    expect(await readOtherEngines(run)).toEqual([]);
  });

  it('asks for command lines only of large Python processes', async () => {
    const run = ps([
      { gib: 0.5, path: PYTHON, args: '-m mlx_lm.server' },
      { gib: 4, path: '/x/editor' },
      { gib: 4, path: PYTHON, args: '-m mlx_lm.server' },
    ]);
    await readOtherEngines(run);
    expect(run.mock.calls.map(([, args]) => args.at(-1))).toEqual(['pid=,rss=,comm=', '1,102']);
  });

  it('is null when either list is unreadable or empty', async () => {
    expect(await readOtherEngines(() => Promise.resolve(failed))).toBeNull();
    expect(await readOtherEngines(() => Promise.resolve(ok('')))).toBeNull();
    const list = ps([{ gib: 4, path: PYTHON, args: '-m mlx_lm' }]);
    expect(
      await readOtherEngines((file, args) =>
        args.includes('-p') ? Promise.resolve(failed) : list(file, args),
      ),
    ).toBeNull();
  });
});

it('the host report holds no path, argument, pid or unlisted program', async () => {
  const run = ps([
    { gib: 5, path: PYTHON, args: '-m mlx_lm.server --api-key PLACEHOLDER-SECRET' },
    { gib: 4, path: PYTHON, args: '/work/private-job.py --token PLACEHOLDER-SECRET' },
    { gib: 3, path: '/work/unlisted-program' },
  ]);
  const report = await probeHost({
    tools: {
      run: (file, args) => (file === '/bin/ps' ? run(file, args) : Promise.resolve(failed)),
      canExecute: () => Promise.resolve(false),
      freeBytes: () => Promise.resolve(1),
    },
  });
  expect(report.otherEngines).toEqual([{ name: 'mlx_lm', residentBytes: 5 * GIB }]);
  const text = JSON.stringify(report);
  for (const hidden of ['PLACEHOLDER', 'private-job', 'unlisted', '/opt/python', 'api-key']) {
    expect(text).not.toContain(hidden);
  }
});
