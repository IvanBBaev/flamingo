import { readFileSync } from 'node:fs';
import { hostReportSchema } from '@memfit/contracts';
import { describe, expect, it } from 'vitest';
import { probeHost, type HostTools } from './index.ts';
import type { RunResult } from './run.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const ok = (stdout: string): RunResult => ({ status: 'ok', stdout, detail: '' });
const missing = (file: string): RunResult => ({
  status: 'missing',
  stdout: '',
  detail: `${file}: ENOENT`,
});
const GIB = 1024 ** 3;
const VM_STAT = readFileSync(new URL('../memory/fixtures/vm_stat.txt', import.meta.url), 'utf8');

function answer(file: string, args: readonly string[]): RunResult {
  if (file === '/usr/sbin/sysctl') return ok(fixture('sysctl-hw.txt'));
  if (file === '/usr/bin/sw_vers') return ok(fixture('sw_vers.txt'));
  if (file === '/usr/bin/pmset' && args.includes('batt')) return ok(fixture('pmset-batt.txt'));
  if (file === '/usr/bin/pmset' && args.includes('therm')) return ok(fixture('pmset-therm.txt'));
  if (file === '/usr/bin/osascript') return ok(fixture('osascript-facts.txt'));
  if (file === '/usr/sbin/ioreg') return ok(fixture('ioreg-agx.txt'));
  if (file === '/usr/bin/vm_stat') return ok(VM_STAT);
  if (file === '/bin/ps') return ok('    1  20000 /sbin/launchd\n');
  return missing(file);
}

describe('probeHost', () => {
  it('builds HostReport v0 from the recorded tool output', async () => {
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const freeAsked: string[] = [];
    const tools: Partial<HostTools> = {
      run: (file, args) => {
        calls.push({ file, args });
        return Promise.resolve(answer(file, args));
      },
      canExecute: (path) =>
        Promise.resolve(path === '/usr/bin/footprint' || path === '/opt/homebrew/bin/llama-server'),
      freeBytes: (path) => {
        freeAsked.push(path);
        return Promise.resolve(path === '/home' ? 100 * GIB : null);
      },
      home: '/home',
      path: '/usr/bin:relative/bin',
    };
    const report = await probeHost({ tools });
    expect(hostReportSchema.parse(report)).toEqual(report);
    expect(report).toEqual({
      schema: 'memfit.host-report/0',
      chip: 'Apple M5',
      model: 'Mac17,2',
      cores: { perf: 4, eff: 6, gpu: 10 },
      memBytes: 24 * GIB,
      wireLimitBytes: 16 * GIB,
      gpuWorkingSetBytes: 19069665280,
      availableBytes: (10661 + 255758 + 877 + 16) * 16384,
      otherEngines: [],
      swapUsedBytes: Math.round(13741.06 * 1024 ** 2),
      macos: '27.0.1 (26A434)',
      power: 'ac',
      lowPowerMode: false,
      thermal: 'nominal',
      diskFreeBytes: 100 * GIB,
      macClass: 'M5-24GB',
      engines: [],
      tools: { footprint: true, vmtouch: null, llamaServer: '/opt/homebrew/bin/llama-server' },
      notes: ['iogpu.wired_limit_mb unset; using the estimated default 17179869184 bytes'],
    });
    // Free disk is read at the nearest existing ancestor of ~/.memfit/models.
    expect(freeAsked).toEqual(['/home/.memfit/models', '/home/.memfit', '/home']);
    // argv arrays only.
    for (const call of calls) expect(Array.isArray(call.args)).toBe(true);
  });

  it('uses a set iogpu.wired_limit_mb as the wire limit', async () => {
    const report = await probeHost({
      tools: {
        run: (file, args) =>
          Promise.resolve(
            file === '/usr/sbin/sysctl'
              ? ok(
                  fixture('sysctl-hw.txt').replace(
                    'iogpu.wired_limit_mb: 0',
                    'iogpu.wired_limit_mb: 20480',
                  ),
                )
              : answer(file, args),
          ),
        freeBytes: () => Promise.resolve(1),
      },
    });
    expect(report.wireLimitBytes).toBe(20 * GIB);
    expect(report.notes).toEqual([]);
  });

  it('every tool missing: a valid report with fail-safe defaults and warnings, no throw', async () => {
    const warnings: string[] = [];
    const report = await probeHost({
      onWarning: (m) => warnings.push(m),
      tools: {
        run: (file) => Promise.resolve(missing(file)),
        canExecute: () => Promise.resolve(false),
        freeBytes: () => Promise.resolve(null),
        home: '/nowhere',
        path: '',
      },
    });
    expect(report).toMatchObject({
      chip: 'unknown',
      model: null,
      gpuWorkingSetBytes: null,
      lowPowerMode: null,
      availableBytes: null,
      otherEngines: null,
      cores: { perf: 0, eff: 0, gpu: null },
      memBytes: 0,
      macos: 'unknown',
      power: 'battery',
      thermal: 'unknown',
      diskFreeBytes: 0,
      macClass: 'unknown-0GB',
      tools: { footprint: false, vmtouch: null, llamaServer: null },
    });
    expect(report.notes).toEqual(warnings);
    // One line per value, and none carries a path of this Mac.
    expect(warnings).toHaveLength(17);
    expect(new Set(warnings).size).toBe(17);
    expect(warnings.join('\n')).not.toContain('/nowhere');
  });

  it.skipIf(process.env.MEMFIT_REAL_TOOLS !== '1')(
    'probes this Mac (MEMFIT_REAL_TOOLS=1)',
    async () => {
      const report = await probeHost();
      expect(report.memBytes).toBeGreaterThan(0);
      expect(report.chip).toMatch(/^Apple /);
      expect(report.tools.footprint).toBe(true);
      console.log(
        `probeHost: ${report.chip} ${report.macClass} cores=${JSON.stringify(report.cores)} ` +
          `macos=${report.macos} power=${report.power} thermal=${report.thermal}`,
      );
    },
  );
});
