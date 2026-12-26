import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RunResult } from '../hardware/run.ts';
import { probeMemory } from './index.ts';
import {
  parseAvailableBytes,
  parseCompressedBytes,
  parsePressureLevel,
  parseSwapUsed,
} from './parse.ts';

const vmStat = readFileSync(new URL('fixtures/vm_stat.txt', import.meta.url), 'utf8');
const ok = (stdout: string): RunResult => ({ status: 'ok', stdout, detail: '' });

describe('memory parsers', () => {
  it('read swap, pressure and the compressor', () => {
    expect(parseSwapUsed('total = 11264.00M  used = 10406.81M  free = 857.19M  (encrypted)')).toBe(
      Math.round(10406.81 * 1024 ** 2),
    );
    expect(parsePressureLevel('1\n')).toBe('normal');
    expect(parsePressureLevel('kern.memorystatus_vm_pressure_level: 4')).toBe('critical');
    expect(parsePressureLevel('9')).toBeNull();
    expect(parseCompressedBytes(vmStat)).toBe(749829 * 16384);
    expect(parseCompressedBytes('')).toBeNull();
  });

  it('add up the available pages, or give null when a count is absent', () => {
    expect(parseAvailableBytes(vmStat)).toBe((10661 + 255758 + 877 + 16) * 16384);
    expect(parseAvailableBytes(vmStat.replace(/^Pages purgeable.*$/m, ''))).toBeNull();
    expect(parseAvailableBytes('')).toBeNull();
  });
});

describe('probeMemory', () => {
  it('returns one system-wide MemorySample', async () => {
    const sample = await probeMemory({
      tools: {
        run: (file, args) =>
          Promise.resolve(
            file === '/usr/bin/vm_stat'
              ? ok(vmStat)
              : args.includes('vm.swapusage')
                ? ok('total = 2048.00M  used = 1024.00M  free = 1024.00M  (encrypted)\n')
                : ok('1\n'),
          ),
      },
    });
    expect(sample).toEqual({
      tMs: 0,
      footprintBytes: 0,
      modelResidentBytes: null,
      swapUsedBytes: 1024 ** 3,
      compressedBytes: 749829 * 16384,
      pressure: 'normal',
    });
  });

  it('missing tools: fail-safe values and warnings, no throw', async () => {
    const warnings: string[] = [];
    const sample = await probeMemory({
      onWarning: (m) => warnings.push(m),
      tools: {
        run: (file) =>
          Promise.resolve({ status: 'missing', stdout: '', detail: `${file}: ENOENT` }),
      },
    });
    expect(sample).toMatchObject({ swapUsedBytes: 0, compressedBytes: 0, pressure: 'warn' });
    expect(warnings).toHaveLength(3);
  });
});
