import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { pidIsAlive } from '../lock/index.ts';
import { matrixFakes, testMatrix } from './fixtures/matrix.ts';
import { guardSession } from './guarded.ts';
import { runBench } from './index.ts';
import {
  engineNote,
  identifyProcess,
  LeftoverEngineError,
  leftoverTools,
  sweepLeftoverEngines,
  type LeftoverTools,
  type ProcessIdentity,
} from './leftover.ts';
import { runMatrix } from './matrix.ts';

const TIMEOUT_MS = 60_000;
let out = '';
let runDir = '';
let warnings: string[] = [];
const warn = (message: string) => void warnings.push(message);
/** Only processes a test started itself; whatever is left of them is ended after it. */
let children: ChildProcess[] = [];
let enginePid: number | undefined;

beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'memfit-leftover-'));
  runDir = join(out, 'run');
  await mkdir(runDir);
  warnings = [];
  children = [];
  enginePid = undefined;
});
afterEach(async () => {
  for (const child of children)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  if (enginePid !== undefined && pidIsAlive(enginePid)) process.kill(enginePid, 'SIGKILL');
  await rm(out, { recursive: true, force: true });
});

const noteOf = (pid: number) => join(runDir, `engine-${pid}.json`);
const writeNote = (pid: number, note: unknown) => writeFile(noteOf(pid), JSON.stringify(note));

/** A process of this test that only waits; `script` may make it ignore SIGTERM. */
async function standIn(script = ''): Promise<ChildProcess & { pid: number }> {
  const code = `${script};setInterval(()=>{},1000);console.log('up')`;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] });
  children.push(child);
  await new Promise((resolve) => child.stdout!.once('data', resolve));
  return child as ChildProcess & { pid: number };
}

/** A bench killed with SIGKILL while its engine runs; returns the engine's PID. */
async function killedBench(): Promise<number> {
  const script = fileURLToPath(new URL('./fixtures/killed-bench.ts', import.meta.url));
  const child = spawn(process.execPath, [script, out], { stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(child);
  const exited = new Promise((resolve) => child.once('exit', resolve));
  enginePid = await new Promise<number>((resolve, reject) => {
    child.stdout.once('data', (chunk: Buffer) => resolve(Number(chunk.toString())));
    child.once('exit', () => reject(new Error('the fixture ended early')));
  });
  child.kill('SIGKILL');
  await exited;
  expect(pidIsAlive(enginePid)).toBe(true);
  return enginePid;
}

/** Tools that know one fake process and record the signals; `dies` tells which one ends it. */
function fakeTools(pid: number, live: ProcessIdentity | null, dies?: NodeJS.Signals) {
  let clock = 0;
  let process_ = live;
  const kill = vi.fn((_pid: number, signal: NodeJS.Signals) => {
    if (signal === dies) process_ = null;
  });
  const tools: LeftoverTools = {
    ...leftoverTools(),
    identify: (asked) => Promise.resolve(asked === pid ? process_ : null),
    kill,
    now: () => clock,
    sleep: (ms) => Promise.resolve((clock += ms)),
  };
  return { tools, kill };
}

describe('leftover engines (P0-60)', () => {
  it.each(['single run', 'matrix'])(
    'AC3: the engine of a killed bench is ended at the next start (%s)',
    async (mode) => {
      const pid = await killedBench();
      const c = { ...matrixFakes(out), warn };
      const order: string[] = [];
      const probeHost: typeof c.probeHost = async () => {
        order.push(`pre-flight, engine alive: ${pidIsAlive(pid)}`);
        return matrixFakes(out).probeHost();
      };
      const cell = testMatrix(out).cells[0]!;
      if (mode === 'matrix')
        await runMatrix(
          { ...testMatrix(out), cells: [cell] },
          { ...c, probeHost },
          { keepAwake: () => () => {} },
        );
      else
        await runBench(
          { flags: { ...cell, parity: false, out }, command: ['memfit', 'bench'] },
          { ...c, probeHost },
        );
      expect(order[0]).toBe('pre-flight, engine alive: false');
      expect(warnings).toContain(`ended the engine a killed bench left behind, PID ${pid}`);
      // The run's own engine is gone and its note with it.
      expect(await readdir(runDir)).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it('AC3: a live process with another command line or start time is never signalled', async () => {
    const child = await standIn();
    const live = (await identifyProcess(child.pid))!;
    for (const change of [
      { command: `${live.command} --other` },
      { startedAtMs: live.startedAtMs - 60_000 },
    ]) {
      await writeNote(child.pid, { pid: child.pid, ...live, ...change });
      const kill = vi.fn();
      expect(await sweepLeftoverEngines(runDir, warn, { ...leftoverTools(), kill })).toEqual([]);
      expect(kill).not.toHaveBeenCalled();
      expect(await readdir(runDir)).toEqual([]);
    }
    expect(warnings).toEqual(
      Array(2).fill(`PID ${child.pid} is no longer the engine a killed bench noted; left it alone`),
    );
    expect(pidIsAlive(child.pid)).toBe(true);
  });

  it('never signals PID 0, PID 1, the bench itself or the PID of a broken note', async () => {
    const live = { startedAtMs: 1000, command: 'engine' };
    const kill = vi.fn();
    const identify = vi.fn(() => Promise.resolve(live));
    for (const pid of [0, 1, process.pid]) await writeNote(pid, { pid, ...live });
    await writeNote(4321, { pid: 4322, ...live });
    await writeNote(4323, { pid: 4323, command: 'engine' });
    await writeFile(noteOf(4324), '{"pid":43');
    await writeFile(`${noteOf(4325)}.tmp`, JSON.stringify({ pid: 4325, ...live }));
    await writeFile(join(runDir, 'other.json'), '{}');
    expect(
      await sweepLeftoverEngines(runDir, warn, { ...leftoverTools(), identify, kill }),
    ).toEqual([]);
    expect(identify).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
    expect(warnings).toHaveLength(6);
    expect(await readdir(runDir)).toEqual(['other.json']);
  });

  it('uses SIGKILL only after the grace period, and refuses when even that fails', async () => {
    const live = { startedAtMs: 1000, command: 'engine' };
    await writeNote(4321, { pid: 4321, ...live });
    const stubborn = fakeTools(4321, live, 'SIGKILL');
    expect(await sweepLeftoverEngines(runDir, warn, stubborn.tools)).toEqual([4321]);
    expect(stubborn.kill.mock.calls).toEqual([
      [4321, 'SIGTERM'],
      [4321, 'SIGKILL'],
    ]);
    await writeNote(4321, { pid: 4321, ...live });
    const immortal = fakeTools(4321, live);
    await expect(sweepLeftoverEngines(runDir, warn, immortal.tools)).rejects.toThrow(
      LeftoverEngineError,
    );
    expect(await readdir(runDir)).toEqual(['engine-4321.json']);
  });

  it('does not send SIGKILL to a process that took the PID over', async () => {
    const live = { startedAtMs: 1000, command: 'engine' };
    await writeNote(4321, { pid: 4321, ...live });
    const { tools, kill } = fakeTools(4321, live);
    const seen = [live, live, { startedAtMs: 9000, command: 'something else' }];
    const identify = () => Promise.resolve(seen.length > 1 ? seen.shift()! : seen[0]!);
    expect(await sweepLeftoverEngines(runDir, warn, { ...tools, identify })).toEqual([4321]);
    expect(kill.mock.calls).toEqual([[4321, 'SIGTERM']]);
  });

  it('keeps the note and refuses when the process cannot be identified', async () => {
    const live = { startedAtMs: 1000, command: 'engine' };
    await writeNote(4321, { pid: 4321, ...live });
    const kill = vi.fn();
    const identify = () => Promise.reject(new Error('ps failed'));
    await expect(
      sweepLeftoverEngines(runDir, warn, { ...leftoverTools(), identify, kill }),
    ).rejects.toThrow('PID 4321');
    expect(kill).not.toHaveBeenCalled();
    expect(await readdir(runDir)).toEqual(['engine-4321.json']);
  });

  it('a missing run directory is empty', async () => {
    expect(await sweepLeftoverEngines(join(out, 'none'), warn)).toEqual([]);
  });

  it('a failed ps is not a process that is gone', async () => {
    const run = () => Promise.resolve({ status: 'failed' as const, stdout: '', detail: 'no ps' });
    await expect(identifyProcess(4321, run, () => true)).rejects.toThrow('no ps');
    expect(await identifyProcess(4321, run, () => false)).toBeNull();
  });

  it('an engine is noted while it runs, and a failed launch leaves no note', async () => {
    const c = { ...matrixFakes(out), warn };
    const session = guardSession(await c.openEngine(FAKE_ENGINE_RECIPE), c);
    const engine = await session.launch({ model: FAKE_ENGINE_RECIPE, ctx: 2048 });
    try {
      await vi.waitFor(async () => {
        const note = JSON.parse(await readFile(noteOf(engine.pid), 'utf8')) as { command: string };
        expect(note).toMatchObject({ pid: engine.pid, startedAtMs: expect.any(Number) as number });
        expect(note.command).toContain('engine-fake/bin.mjs');
      });
    } finally {
      await engine.stop();
    }
    expect(await readdir(runDir)).toEqual([]);
    const abort = AbortSignal.timeout(50);
    await expect(session.launch({ model: FAKE_ENGINE_RECIPE, ctx: 2048 }, abort)).rejects.toThrow();
    expect(await readdir(runDir)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('a changed command line is noted again, and a running engine keeps its note', async () => {
    let live: ProcessIdentity | null = { startedAtMs: 1000, command: '/usr/bin/env engine' };
    const note = engineNote(runDir, 4321, warn, () => Promise.resolve(live));
    note.write();
    await vi.waitFor(async () => expect(await readdir(runDir)).toEqual(['engine-4321.json']));
    live = { startedAtMs: 1000, command: 'python3 engine' };
    note.write();
    await note.remove();
    expect(await readFile(noteOf(4321), 'utf8')).toContain('python3 engine');
    live = null;
    await note.remove();
    expect(await readdir(runDir)).toEqual([]);
  });

  it('a note that cannot be written only warns', async () => {
    await writeFile(join(out, 'file'), '');
    const live = { startedAtMs: 1000, command: 'engine' };
    const note = engineNote(join(out, 'file'), 4321, warn, () => Promise.resolve(live));
    note.write();
    await vi.waitFor(() => expect(warnings).toHaveLength(1));
    expect(warnings[0]).toContain('cannot write the note of engine PID 4321');
  });
});
