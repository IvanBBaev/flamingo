import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { RunCommand } from '@memfit/footprint';
import { keepAwake } from './awake.ts';
import { mustForward, startCommand } from './command.ts';
import { MIB } from '../phases/cache/ballast-size.ts';
import { sampleHoldMemory, worsePressure } from './report.ts';
import { interruptSignal } from './index.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const node = (script: string, ...args: string[]) => [process.execPath, '-e', script, ...args];

it.each([
  ['exit 0', 'process.exit(0)', 0],
  ['a status above 128', 'process.exit(200)', 200],
  ['a signal', "process.kill(process.pid, 'SIGTERM')", 143],
])('gives the status of a command that ends with %s', async (_name, script, status) => {
  const running = startCommand(node(script), () => undefined);
  expect(await running.ended).toBe(status);
  running.kill('SIGTERM');
});

it('passes arguments without a shell, and the environment', async () => {
  vi.stubEnv('MEMFIT_HOLD_TEST', 'seen');
  onTestFinished(() => void vi.unstubAllEnvs());
  const script =
    "process.exit(process.argv[1] === '$HOME; a  b' && process.env.MEMFIT_HOLD_TEST === 'seen' ? 9 : 1)";
  expect(await startCommand(node(script, '$HOME; a  b'), () => undefined).ended).toBe(9);
});

it('tells a missing command from one that cannot be started', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-hold-command-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'plain.txt');
  await writeFile(file, 'not a program', { mode: 0o600 });
  const warnings: string[] = [];
  const warn = (message: string): void => void warnings.push(message);
  expect(await startCommand([join(dir, 'missing')], warn).ended).toBe(127);
  expect(await startCommand([file], warn).ended).toBe(126);
  expect(warnings).toEqual([
    expect.stringMatching(/^cannot start .*missing: .*ENOENT/),
    expect.stringMatching(/^cannot start .*plain\.txt: .*EACCES/),
  ]);
});

it('forwards all but the Ctrl-C of a terminal', () => {
  expect(mustForward('SIGINT', true)).toBe(false);
  expect(mustForward('SIGINT', false)).toBe(true);
  expect(mustForward('SIGTERM', true)).toBe(true);
  expect(mustForward('SIGHUP', true)).toBe(true);
});

it('reports every interrupt to a listener until it leaves', () => {
  const interrupt = interruptSignal();
  onTestFinished(() => interrupt.dispose());
  const seen: string[] = [];
  const stop = interrupt.onInterrupt((name) => void seen.push(name));
  process.emit('SIGHUP', 'SIGHUP');
  process.emit('SIGHUP', 'SIGHUP');
  stop();
  process.emit('SIGHUP', 'SIGHUP');
  expect(seen).toEqual(['SIGHUP', 'SIGHUP']);
  expect(interrupt.signal.aborted).toBe(true);
});

const tools = (swap: string, level: string): { run: RunCommand } => ({
  run: (_file, args) => {
    const stdout = args[1] === 'vm.swapusage' ? swap : args[1]?.startsWith('kern') ? level : '';
    return Promise.resolve({ status: 'ok', stdout, detail: '' });
  },
});

it('AC4: samples swap and pressure, and says null for what it cannot read', async () => {
  const swap = 'total = 2048.00M  used = 768.00M  free = 1280.00M  (encrypted)\n';
  expect(await sampleHoldMemory(tools(swap, '4\n'))).toEqual({
    swapUsedBytes: 768 * MIB,
    pressure: 'critical',
  });
  expect(await sampleHoldMemory(tools('', ''))).toEqual({ swapUsedBytes: null, pressure: null });
});

it('orders the pressure levels, an unknown one last', () => {
  expect(worsePressure(null, 'normal')).toBe('normal');
  expect(worsePressure('critical', 'warn')).toBe('critical');
  expect(worsePressure('normal', 'warn')).toBe('warn');
  expect(worsePressure(null, null)).toBeNull();
});

it('keeps awake with a helper that it stops, and only on macOS', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-hold-awake-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const warnings: string[] = [];
  // A missing helper is a warning; the hold goes on. No test starts the real caffeinate.
  const stop = keepAwake((m) => void warnings.push(m), join(dir, 'caffeinate'), 'darwin');
  await vi.waitFor(() => expect(warnings).toHaveLength(1), { timeout: within(20_000) });
  expect(warnings[0]).toMatch(/^caffeinate: .*ENOENT/);
  stop();
  keepAwake((m) => void warnings.push(m), join(dir, 'caffeinate'), 'linux')();
  expect(warnings).toHaveLength(1);
});
