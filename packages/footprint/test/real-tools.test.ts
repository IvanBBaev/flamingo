import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFootprintJson, runCommand, sampleFootprint, treeFootprint } from '../src/index.ts';

// Opt-in: talks to the real Apple tools. The gate never sets MEMFIT_REAL_TOOLS.
const real = process.env.MEMFIT_REAL_TOOLS === '1';

describe.skipIf(!real)('AC3: real tools (MEMFIT_REAL_TOOLS=1)', () => {
  it('sampling this process is within 10% of `footprint <pid>`', { timeout: 30_000 }, async () => {
    const hold = Buffer.alloc(64 * 1024 * 1024, 1); // a stable, clearly measurable footprint
    const warnings: string[] = [];
    const series = await sampleFootprint(process.pid, {
      intervalMs: 100,
      durationMs: 2_000,
      onWarning: (m) => warnings.push(m),
    });

    const dir = await mkdtemp(join(tmpdir(), 'memfit-ac3-'));
    let reference: number;
    try {
      const out = join(dir, 'one.json');
      const result = await runCommand('/usr/bin/footprint', [
        '--noCategories',
        '-j',
        out,
        String(process.pid),
      ]);
      expect(result.status, result.detail).toBe('ok');
      const [tick] = parseFootprintJson(await readFile(out, 'utf8')) ?? [];
      reference = tick === undefined ? 0 : treeFootprint(tick, [process.pid]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    const last = series.samples.at(-1)?.footprintBytes ?? 0;
    const deviation = Math.abs(last - reference) / reference;
    console.log(
      `AC3: samples=${series.samples.length} hz=${series.hz} last=${last} reference=${reference} ` +
        `deviation=${(deviation * 100).toFixed(2)}% warnings=${JSON.stringify(warnings)}`,
    );
    expect(hold.length).toBeGreaterThan(0);
    expect(series.source).toBe('footprint');
    expect(series.samples.length).toBeGreaterThan(5);
    expect(series.hz).toBeGreaterThanOrEqual(9.5);
    expect(deviation).toBeLessThan(0.1);
  });

  it('P0-48 AC4: the options of the sampler report the lifetime peak', async () => {
    const child = spawn(
      process.execPath,
      ['-e', "console.log('ready'); setInterval(() => {}, 1000);"],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    try {
      await new Promise((resolve) => child.stdout.once('data', resolve));
      const series = await sampleFootprint(child.pid ?? 0, { intervalMs: 100, durationMs: 2_000 });
      console.log(
        `P0-48: hz=${series.hz} sampled=${series.sampledPeakBytes} kernel=${series.kernelPeakBytes}`,
      );
      expect(series.source).toBe('footprint');
      expect(series.kernelPeakBytes).toBeGreaterThanOrEqual(series.sampledPeakBytes ?? Infinity);
    } finally {
      child.kill('SIGKILL');
    }
  }, 30_000);

  it('P0-49: top gives the purgeable memory of a process without root', async () => {
    const child = spawn('/bin/sleep', ['120'], { stdio: 'ignore' });
    try {
      // Starting `top` takes many seconds on a busy Mac.
      const series = await sampleFootprint(child.pid ?? 0, { intervalMs: 500, durationMs: 45_000 });
      console.log(
        `P0-49: paging=${JSON.stringify(series.paging)} minFree=${series.minFreeBytes} ` +
          `purgeable=${series.treePurgeablePeakBytes} notes=${JSON.stringify(series.notes)}`,
      );
      expect(series.paging).toBeDefined();
      expect(series.minFreeBytes).toBeGreaterThan(0);
      expect(series.treePurgeablePeakBytes).toBe(0);
    } finally {
      child.kill('SIGKILL');
    }
  }, 90_000);
});
