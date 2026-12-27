import { describe, expect, it, vi } from 'vitest';
import * as contracts from '@memfit/contracts';
import { isForcedOffline } from '@memfit/net';
import { commands, EXIT, runCli, VERSION, type CliIo } from '../src/index.ts';

function capture(): CliIo & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    stdout: (text: string) => void (io.out += text),
    stderr: (text: string) => void (io.err += text),
  };
  return io;
}

describe('memfit cli', () => {
  it('registers every command once', () => {
    expect(commands.map((command) => command.name).sort()).toEqual([
      'bench',
      'clean',
      'connect',
      'doctor',
      'hold',
      'import',
      'inspect',
      'models',
      'net',
      'plan',
      'pull',
      'run',
      'serve',
      'status',
    ]);
  });

  it('prints the version', async () => {
    const io = capture();
    expect(await runCli(['--version'], io)).toBe(EXIT.ok);
    expect(io.out).toBe(`${VERSION}\n`);
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('prints help with every command', async () => {
    const io = capture();
    expect(await runCli(['--help'], io)).toBe(EXIT.ok);
    for (const command of commands) expect(io.out).toContain(command.name);
  });

  it('exits 2 without a command or with an unknown one', async () => {
    expect(await runCli([], capture())).toBe(EXIT.usage);
    const io = capture();
    expect(await runCli(['nope'], io)).toBe(EXIT.usage);
    expect(io.err).toContain("unknown command 'nope'");
  });

  // Only skeleton stubs; a command drops out of this list when its story lands.
  it.each(commands.filter((command) => command.stub === true).map((command) => command.name))(
    '%s is a stub that exits 2 with "not implemented"',
    async (name) => {
      const io = capture();
      expect(await runCli([name], io)).toBe(EXIT.usage);
      expect(io.err).toContain('not implemented');
    },
  );

  it('prints Node, the platform and every contract version with --version --json', async () => {
    const io = capture();
    expect(await runCli(['--version', '--json'], io)).toBe(EXIT.ok);
    const info = JSON.parse(io.out) as { contracts: Record<string, number> };
    expect(info).toMatchObject({
      memfit: VERSION,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      contracts: {
        benchRecord: contracts.BENCH_RECORD_CONTRACT_VERSION,
        net: contracts.NET_CONTRACT_VERSION,
      },
    });
    const markers = Object.keys(contracts).filter((name) => name.endsWith('_CONTRACT_VERSION'));
    expect(markers.length).toBeGreaterThan(0);
    expect(Object.keys(info.contracts)).toHaveLength(markers.length);
  });

  it('rejects any other argument of --version', async () => {
    const io = capture();
    expect(await runCli(['--version', '--jsno'], io)).toBe(EXIT.usage);
    expect(io.out).toBe('');
    expect(io.err).toContain("'--jsno'");
  });

  it.each(commands.map((command) => command.name))("'help %s' equals '%s --help'", async (name) => {
    const help = capture();
    const flag = capture();
    expect(await runCli(['help', name], help)).toBe(await runCli([name, '--help'], flag));
    expect([help.out, help.err]).toEqual([flag.out, flag.err]);
  });

  it('prints the usage of bench for help bench', async () => {
    const io = capture();
    expect(await runCli(['help', 'bench'], io)).toBe(EXIT.ok);
    expect(io.out).toMatch(/^Usage: memfit bench/);
  });

  it.each([
    [['bnch'], 'bench'],
    [['help', 'bnch'], 'bench'],
    [['modles', 'ls'], 'models'],
    [['hlep'], 'help'],
  ])('suggests the nearest command for %j', async (argv, name) => {
    const io = capture();
    expect(await runCli(argv, io)).toBe(EXIT.usage);
    expect(io.out).toBe('');
    expect(io.err).toContain(`Did you mean '${name}'?`);
  });

  it('suggests nothing for a name that is close to no command, or for an option', async () => {
    for (const typed of ['frobnicate', 'x', '--offline=1']) {
      const io = capture();
      expect(await runCli([typed], io)).toBe(EXIT.usage);
      expect(io.err).toContain(`'${typed}'`);
      expect(io.err).not.toContain('Did you mean');
    }
  });

  it('passes any exit status of a command on, and rejects one the system would cut', async () => {
    const command = commands.find(({ name }) => name === 'plan');
    if (command === undefined) throw new Error('no plan command');
    const run = vi.spyOn(command, 'run');
    try {
      run.mockResolvedValueOnce(137);
      expect(await runCli(['plan'], capture())).toBe(137);
      for (const status of [256, -1, 1.5, NaN]) {
        run.mockResolvedValueOnce(status);
        await expect(runCli(['plan'], capture())).rejects.toThrow('invalid exit status');
      }
    } finally {
      run.mockRestore();
    }
  });

  it.each(['true', 'yes', '01', ' 1', 'off'])(
    'refuses to run with MEMFIT_OFFLINE=%j',
    async (value) => {
      const io = capture();
      expect(await runCli(['--version'], io, { MEMFIT_OFFLINE: value })).toBe(EXIT.usage);
      expect(io.out).toBe('');
      expect(io.err).toContain('MEMFIT_OFFLINE');
    },
  );

  it('stays online when MEMFIT_OFFLINE is unset, empty or 0', async () => {
    for (const env of [{}, { MEMFIT_OFFLINE: '' }, { MEMFIT_OFFLINE: '0' }]) {
      expect(await runCli(['--version'], capture(), env)).toBe(EXIT.ok);
    }
    // After a command name the flag belongs to the command.
    await runCli(['net', '--offline'], capture(), {});
    expect(isForcedOffline()).toBe(false);
  });
});
