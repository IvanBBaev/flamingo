import { describe, expect, it } from 'vitest';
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
});
