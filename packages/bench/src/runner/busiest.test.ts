import type { RunCommand } from '@memfit/footprint';
import { describe, expect, it } from 'vitest';
import { busiestProcesses, formatBusiest, formatThresholds, loadFails } from './busiest.ts';
import { defaultCollaborators, liveCollaborators } from './index.ts';

/** Canned `ps` output; no test reads the real process list. */
const ps =
  (stdout: string, calls: (readonly string[])[] = []): RunCommand =>
  (_file, args) => {
    calls.push(args);
    return Promise.resolve({ status: 'ok', stdout, detail: '' });
  };

describe('busiest processes (P0-62)', () => {
  it('lists the five largest CPU shares by program name', async () => {
    const calls: (readonly string[])[] = [];
    const list = await busiestProcesses(
      ps(
        '  12.5 node\n 180.0 Google Chrome Helper\n  99.0 ps\n   3.0 a\n   2.0 b\n   1.0 c\n' +
          '   0.5 d\n   0.0 idle\nnot a row\n',
        calls,
      ),
    );
    expect(calls).toEqual([['-Acro', 'pcpu=,comm=']]);
    expect(list.map(({ name }) => name)).toEqual(['Google Chrome Helper', 'node', 'a', 'b', 'c']);
    expect(formatBusiest(list)).toContain('- Google Chrome Helper 180.0 %\n- node 12.5 %\n');
  });

  it('shows no argument, path, user name or control character', async () => {
    const text = formatBusiest(
      await busiestProcesses(
        ps(
          [
            ' 90.0 /Users/someone/bin/server --api-key sk-secret-1',
            ' 80.0 node /Users/someone/app/main.js token=sk-secret-2',
            ' 70.0 worker PASSWORD=sk-secret-3 /x',
            ' 60.0 /Applications/My App.app/Contents/MacOS/My App -k sk-secret-4',
            ' 50.0 \u001b[31mred',
          ].join('\n'),
        ),
      ),
    );
    expect(text).toBe(
      'Busiest processes (CPU, 100 % is one core):\n' +
        '- server 90.0 %\n- node 80.0 %\n- worker 70.0 %\n- My App 60.0 %\n- [31mred 50.0 %\n',
    );
  });

  it('says unknown when ps fails', async () => {
    const failing: RunCommand = () =>
      Promise.resolve({ status: 'missing', stdout: '', detail: 'no ps' });
    expect(formatBusiest(await busiestProcesses(failing))).toBe('Busiest processes: unknown\n');
  });

  it('is asked for only when the load fails, and only by the live command', () => {
    expect(loadFails(['on battery', 'background load 3.10 above 2.50 (10 cores)'])).toBe(true);
    expect(loadFails(['on battery'])).toBe(false);
    expect(defaultCollaborators().busiest).toBeUndefined();
    expect(liveCollaborators().busiest).toBe(busiestProcesses);
  });
});

it('names every threshold in force', () => {
  expect(formatThresholds()).toMatchInlineSnapshot(`
    "Thresholds:
    - AC power: required
    - low power mode off: required
    - thermal state: nominal
    - available RAM: at least 2048 MiB
    - no other engine in memory: required
    - swap in use at start: at most 0 MiB
    - background load: at most 0.25 per core
    - swap change during a run: at most 0 MiB
    - memory pressure during a run: normal
    - A/A spread: at most 5 %
    - canary deviation: at most 5 %
    "
  `);
});
