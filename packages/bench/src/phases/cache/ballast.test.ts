import { describe, expect, it } from 'vitest';
import type { HostReport } from '@memfit/contracts';
import type { RunCommand } from '@memfit/footprint';
import { placeBallast, type BallastProcess, type BallastTools } from './ballast.ts';
import { ballastBytes, GIB, MIB } from './ballast-size.ts';
import { fakeBallastTools, TINY_FILLER_SHAPE, vmStatText } from './fakes.ts';
import { planFiller } from './gguf-filler.ts';

const PAGE = 16_384;
const WIRED = 1_000;
const ANON = 1_000;
const BASELINE = (WIRED + ANON) * PAGE;
/** RAM for `--enforced 1` that leaves a 2 MiB ballast after the baseline. */
const MEM = GIB + BASELINE + 2 * MIB;

const HOST: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: MEM,
  wireLimitBytes: MEM,
  swapUsedBytes: 0,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 100 * GIB,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: '/fake/vmtouch', llamaServer: '/fake/llama-server' },
};

const PLAN = planFiller(ballastBytes(MEM, GIB, BASELINE), TINY_FILLER_SHAPE);
if (PLAN === null) throw new Error('no plan');
/** Pages a wired ballast adds to "Pages wired down". */
const BALLAST_PAGES = Math.ceil(PLAN.totalBytes / PAGE);

/** A fake system: `vm_stat`, `sysctl` and the ballast processes, with a call log. */
function system(
  options: {
    wireLimit?: string;
    swapAfter?: string;
    /** Which starters actually wire the filler. */
    wires?: { llama?: boolean; vmtouch?: boolean };
    failLlama?: string;
  } = {},
) {
  const log: string[] = [];
  let wiredBy: string | null = null;
  let swap = 'total = 2048.00M  used = 512.00M  free = 1536.00M  (encrypted)';
  const run: RunCommand = (file, args) => {
    if (file === '/fake/vm_stat') {
      const wired = WIRED + (wiredBy === null ? 0 : BALLAST_PAGES);
      return Promise.resolve({
        status: 'ok',
        stdout: vmStatText({ wired, anonymous: ANON }),
        detail: '',
      });
    }
    if (args[1] === 'vm.user_wire_limit') {
      return Promise.resolve({ status: 'ok', stdout: `${options.wireLimit ?? MEM}\n`, detail: '' });
    }
    if (args[1] === 'vm.swapusage') {
      if (wiredBy !== null && options.swapAfter !== undefined) swap = options.swapAfter;
      return Promise.resolve({ status: 'ok', stdout: swap, detail: '' });
    }
    return Promise.resolve({ status: 'missing', stdout: '', detail: file });
  };
  const processOf = (name: string, pid: number, wires: boolean): BallastProcess => {
    if (wires) wiredBy = name;
    let stopped = false;
    return {
      pid,
      stop: () => {
        if (!stopped) log.push(`stop ${name}`);
        stopped = true;
        if (wiredBy === name) wiredBy = null;
        return Promise.resolve();
      },
    };
  };
  let clock = 0;
  const tools: BallastTools = fakeBallastTools({
    run,
    vmStatPath: '/fake/vm_stat',
    runDir: '/fake/run',
    mkdir: (path) => {
      log.push(`mkdir ${path}`);
      return Promise.resolve();
    },
    writeFiller: (path, plan) => {
      log.push(`write ${path} ${plan.totalBytes}`);
      return Promise.resolve();
    },
    removeFile: (path) => {
      log.push(`remove ${path}`);
      return Promise.resolve();
    },
    startLlama: (llamaServer, filler) => {
      log.push(`start ${llamaServer} ${filler}`);
      if (options.failLlama !== undefined) return Promise.reject(new Error(options.failLlama));
      return Promise.resolve(processOf('llama', 900, options.wires?.llama ?? true));
    },
    startVmtouchLock: (vmtouch, filler) => {
      log.push(`start ${vmtouch} ${filler}`);
      return Promise.resolve(processOf('vmtouch', 901, options.wires?.vmtouch ?? true));
    },
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    pollMs: 100,
    wireTimeoutMs: 300,
    warn: (message) => log.push(`warn ${message}`),
  });
  return { tools, log };
}

const request = { enforcedGb: 1, host: HOST, freeBytes: 7 * GIB };

describe('placeBallast', () => {
  it('wires the ballast with llama-server --mlock and releases it once', async () => {
    const { tools, log } = system();
    const placed = await placeBallast(request, tools);
    expect(placed.enforcement).toEqual({
      mode: 'enforced',
      capBytes: GIB,
      ballastBytes: PLAN.totalBytes,
      wiredVerified: true,
      baselineBytes: BASELINE,
      starter: 'llama-server --mlock',
      userWireLimitBytes: MEM,
    });
    const filler = log.find((line) => line.startsWith('write '))?.split(' ')[1] ?? '';
    expect(filler).toMatch(/^\/fake\/run\/ballast-1-\d+\.gguf$/);
    expect(log).toEqual([
      'mkdir /fake/run',
      `write ${filler} ${PLAN.totalBytes}`,
      `start /fake/llama-server ${filler}`,
    ]);
    expect(tools.registry.size).toBe(1);
    await placed.release?.();
    await placed.release?.();
    expect(log.slice(3)).toEqual(['stop llama', `remove ${filler}`]);
    expect(tools.registry.size).toBe(0);
  });

  it('falls back to vmtouch -l when llama-server does not wire in time', async () => {
    const { tools, log } = system({ wires: { llama: false } });
    const placed = await placeBallast(request, tools);
    expect(placed.enforcement).toMatchObject({
      mode: 'enforced',
      wiredVerified: true,
      starter: 'vmtouch -l',
    });
    expect(placed.notApplied).toBeUndefined();
    expect(log.filter((line) => /^(start|stop)/.test(line)).map((l) => l.split(' ')[1])).toEqual([
      '/fake/llama-server',
      'llama',
      '/fake/vmtouch',
    ]);
    await placed.release?.();
    expect(log).toContain('stop vmtouch');
  });

  it('falls back to vmtouch -l when llama-server fails to start', async () => {
    const { tools } = system({ failLlama: 'mlock failed: Cannot allocate memory' });
    const placed = await placeBallast(request, tools);
    expect(placed.enforcement.mode).toBe('enforced');
    await placed.release?.();
  });

  it('is unenforced, with the filler removed, when nothing wires it', async () => {
    const { tools, log } = system({ wires: { llama: false, vmtouch: false } });
    const placed = await placeBallast(request, tools);
    const why =
      'the ballast could not be wired (llama-server --mlock: not wired within 300 ms; ' +
      'vmtouch -l: not wired within 300 ms)';
    expect(placed).toEqual({
      enforcement: {
        mode: 'unenforced',
        freeBytes: 7 * GIB,
        requestedBytes: GIB,
        reason: why,
      },
      notApplied: why,
    });
    expect(log).toContain('stop llama');
    expect(log).toContain('stop vmtouch');
    expect(log.filter((line) => line.startsWith('remove '))).toHaveLength(1);
    expect(log.at(-1)).toMatch(
      /^warn --enforced 1 GB not applied, the run is unenforced: the ballast could not be wired \(llama-server --mlock: not wired within 300 ms; vmtouch -l: not wired within 300 ms\)$/,
    );
    expect(tools.registry.size).toBe(0);
  });

  it('never asks for root: above vm.user_wire_limit the run is unenforced', async () => {
    const { tools, log } = system({ wireLimit: String(MIB) });
    const placed = await placeBallast(request, tools);
    expect(placed.enforcement.mode).toBe('unenforced');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/exceeds vm\.user_wire_limit .*needs root, which memfit does not use$/);
  });

  it('is unenforced without disk room, without tools or without vm_stat', async () => {
    const disk = system();
    const smallDisk = { ...request, host: { ...HOST, diskFreeBytes: GIB } };
    expect((await placeBallast(smallDisk, disk.tools)).enforcement.mode).toBe('unenforced');
    expect(disk.log[0]).toMatch(/the filler needs .* of free disk/);

    const bare = system();
    const noTools = {
      ...request,
      host: { ...HOST, tools: { footprint: true, vmtouch: null, llamaServer: null } },
    };
    expect((await placeBallast(noTools, bare.tools)).enforcement.mode).toBe('unenforced');
    expect(bare.log).toEqual([
      'warn --enforced 1 GB not applied, the run is unenforced: ' +
        'neither llama-server nor vmtouch is installed',
    ]);

    const warnings: string[] = [];
    const blind = fakeBallastTools({ warn: (message) => warnings.push(message) });
    expect((await placeBallast(request, blind)).enforcement.mode).toBe('unenforced');
    expect(warnings[0]).toMatch(/vm_stat is unreadable/);
  });

  it('needs no ballast when less than the cap is free already', async () => {
    const { tools, log } = system();
    const placed = await placeBallast({ ...request, enforcedGb: 2 }, tools);
    expect(placed).toEqual({
      enforcement: {
        mode: 'enforced',
        capBytes: 2 * GIB,
        ballastBytes: 0,
        wiredVerified: true,
        baselineBytes: BASELINE,
      },
    });
    expect(log).toEqual([]);
  });

  it.each(['unlimited', '-1', '1e30'])('leaves out a wire limit of %s', async (wireLimit) => {
    const placed = await placeBallast(request, system({ wireLimit }).tools);
    expect(placed.enforcement).not.toHaveProperty('userWireLimitBytes');
    await placed.release?.();
  });

  it('reports wiredVerified false when swap grew while wiring', async () => {
    const { tools, log } = system({
      swapAfter: 'total = 2048.00M  used = 900.00M  free = 1148.00M  (encrypted)',
    });
    const placed = await placeBallast(request, tools);
    expect(placed.enforcement).toMatchObject({ mode: 'enforced', wiredVerified: false });
    expect(log.some((line) => line.startsWith('warn ballast is wired, but swap grew'))).toBe(true);
    expect(placed.notApplied).toMatch(/^ballast is wired, but swap grew or is unreadable \(\d+ → /);
    await placed.release?.();
  });

  it('when aborted, stops the process, removes the filler and rejects', async () => {
    const { tools, log } = system({ wires: { llama: false } });
    const controller = new AbortController();
    const aborting: BallastTools = {
      ...tools,
      sleep: () => {
        controller.abort(new Error('interrupted by SIGINT'));
        return Promise.resolve();
      },
    };
    await expect(placeBallast({ ...request, signal: controller.signal }, aborting)).rejects.toThrow(
      'interrupted by SIGINT',
    );
    expect(log).toContain('stop llama');
    expect(log.filter((line) => line.startsWith('remove '))).toHaveLength(1);
    expect(log.some((line) => line.startsWith('start /fake/vmtouch'))).toBe(false);
    expect(tools.registry.size).toBe(0);
    await expect(
      placeBallast({ ...request, signal: AbortSignal.abort() }, system().tools),
    ).rejects.toThrow();
  });
});
