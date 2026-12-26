import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The gate's test step must not see the user's home, or a test could read or write the real
// ~/.memfit (P0-38). This runs the real scripts/gate.sh with `pnpm` and `node` replaced by
// recorders, so no step does any work.

const GATE = fileURLToPath(new URL('../../../scripts/gate.sh', import.meta.url));

type Call = { readonly args: string; readonly home: string; readonly corepack: string };

let dir = '';
let userHome = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-gate-test-'));
  userHome = join(dir, 'user');
  await mkdir(join(dir, 'bin'));
  await mkdir(join(dir, 'tmp'));
  await mkdir(userHome);
  const recorder = `#!/bin/sh
printf '%s\\t%s\\t%s\\n' "$*" "$HOME" "$COREPACK_HOME" >> "$GATE_LOG"
if [ "$*" = '-r test' ]; then
  mkdir "$HOME/.memfit" || exit 9
  exit "$TEST_EXIT"
fi
`;
  for (const name of ['pnpm', 'node']) {
    await writeFile(join(dir, 'bin', name), recorder);
    await chmod(join(dir, 'bin', name), 0o755);
  }
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function runGate(testExit: number): Promise<{ failed: boolean; calls: Call[] }> {
  const env = {
    PATH: [join(dir, 'bin'), '/usr/bin', '/bin'].join(delimiter),
    HOME: userHome,
    TMPDIR: join(dir, 'tmp'),
    GATE_LOG: join(dir, 'log'),
    TEST_EXIT: String(testExit),
  };
  const failed = await new Promise<boolean>((resolve) => {
    execFile('/bin/bash', [GATE], { env }, (error) => resolve(error !== null));
  });
  const calls = (await readFile(join(dir, 'log'), 'utf8'))
    .trimEnd()
    .split('\n')
    .map((line) => {
      const [args = '', home = '', corepack = ''] = line.split('\t');
      return { args, home, corepack };
    });
  return { failed, calls };
}

describe('scripts/gate.sh', () => {
  it('runs the tests, and only them, with a temporary HOME it removes afterwards', async () => {
    const { failed, calls } = await runGate(0);
    expect(failed).toBe(false);
    const tests = calls.filter(({ args }) => args === '-r test');
    expect(tests).toHaveLength(1);
    expect(tests[0]?.home.startsWith(join(dir, 'tmp'))).toBe(true);
    expect(tests[0]?.corepack).toBe(join(userHome, '.cache/node/corepack'));
    const others = calls.filter(({ args }) => args !== '-r test');
    expect(others.length).toBeGreaterThan(0);
    expect(new Set(others.map(({ home }) => home))).toEqual(new Set([userHome]));
    expect(await readdir(join(dir, 'tmp'))).toEqual([]);
    expect(await readdir(userHome)).toEqual([]);
  });

  it('removes the temporary HOME when a test fails, and stops', async () => {
    const { failed, calls } = await runGate(1);
    expect(failed).toBe(true);
    expect(calls.at(-1)?.args).toBe('-r test');
    expect(await readdir(join(dir, 'tmp'))).toEqual([]);
  });
});
