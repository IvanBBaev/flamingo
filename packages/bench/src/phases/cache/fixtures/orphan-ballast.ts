// Test fixture (AC3 of P0-31): places a stand-in ballast the way a bench does, a filler file in
// the run directory plus a detached process whose command line names it, then waits to be
// killed. Killed with SIGKILL, it leaves both behind, as a crashed bench would. No engine.
//
// Usage: node orphan-ballast.ts <run dir>
// Prints one JSON line `{"pid":…,"filler":"…"}` once the stand-in runs.
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [runDir] = process.argv.slice(2);
if (runDir === undefined) {
  process.stderr.write('usage: orphan-ballast.ts <run dir>\n');
  process.exit(2);
}

await mkdir(runDir, { recursive: true, mode: 0o700 });
const filler = join(runDir, `ballast-${process.pid}-1.gguf`);
await writeFile(filler, Buffer.alloc(64 * 1024));
// The stand-in holds the filler the way `vmtouch -l <filler>` does: named on its command line.
const standIn = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 60_000)', filler], {
  detached: true,
  stdio: 'ignore',
});
standIn.unref();
await new Promise<void>((resolve, reject) => {
  standIn.once('spawn', resolve);
  standIn.once('error', reject);
});
process.stdout.write(`${JSON.stringify({ pid: standIn.pid, filler })}\n`);
setInterval(() => undefined, 60_000);
