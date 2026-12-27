import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultLogPath, readCallLog } from '@memfit/net';

// The real entry point in its own process: the switch is per process and has no way back.
const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const SPEC = `hf:org/repo@${'a'.repeat(40)}/model.gguf`;
const REFUSED = `memfit pull: offline (--offline): refused GET https://huggingface.co/org/repo/resolve/${'a'.repeat(40)}/model.gguf (model-download)\n`;
// Loaded before memfit. No test may reach a host: `fetch`, name lookup and sockets only
// report that they were used.
const NO_NETWORK = `data:text/javascript,${encodeURIComponent(`
  import dns from 'node:dns';
  import net from 'node:net';
  const stop = (what) => () => {
    process.stderr.write('NETWORK ' + what + '\\n');
    throw new Error('stopped by the test');
  };
  globalThis.fetch = async () => stop('fetch')();
  dns.lookup = stop('lookup');
  net.Socket.prototype.connect = stop('connect');
`)}`;

let home = '';
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'memfit-offline-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function memfit(args: readonly string[], offline?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  delete env.MEMFIT_OFFLINE;
  if (offline !== undefined) env.MEMFIT_OFFLINE = offline;
  return new Promise<{ code: unknown; stdout: string; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', '--import', NO_NETWORK, MAIN, ...args],
      { env },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
    );
  });
}
const pull = (...extra: string[]) => ['pull', SPEC, '--allow-unverified', ...extra];

describe('memfit offline', () => {
  it.each([
    ['--offline before the command', ['--offline', ...pull()], undefined],
    ['MEMFIT_OFFLINE=1', pull(), '1'],
    ['--offline with MEMFIT_OFFLINE=0', ['--offline', ...pull()], '0'],
    ['pull --offline', pull('--offline'), undefined],
  ])('%s refuses a pull before any connection', async (_name, args, variable) => {
    const result = await memfit(args, variable);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(REFUSED);
    expect(result.stderr).not.toContain('NETWORK');
    // No call was made; as with `pull --offline`, the refusal itself is logged.
    const { calls } = await readCallLog(defaultLogPath(home));
    expect(calls.map((call) => call.outcome)).toEqual(['refused-offline']);
  });

  it('without the switch the same pull reaches fetch, so the tests above can fail', async () => {
    const result = await memfit(pull());
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('NETWORK fetch');
    const { calls } = await readCallLog(defaultLogPath(home));
    expect(calls.map((call) => call.outcome)).toContain('error');
  });

  it('runs no command with an unclear MEMFIT_OFFLINE', async () => {
    const result = await memfit(pull(), 'true');
    expect(result).toMatchObject({ code: 2, stdout: '' });
    expect(result.stderr).toContain("MEMFIT_OFFLINE must be 1 (offline) or 0, not 'true'");
    expect((await readCallLog(defaultLogPath(home))).calls).toEqual([]);
  });
});
