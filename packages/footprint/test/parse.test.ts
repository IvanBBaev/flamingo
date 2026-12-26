import { describe, expect, it } from 'vitest';
import {
  parseFootprintJson,
  parsePressureLevel,
  parsePsPairs,
  parsePsRss,
  parseSwapUsage,
  parseTopMem,
  parseTopPurgeable,
  parseVmStat,
  parseVmtouch,
  processTree,
  treeFootprint,
} from '../src/index.ts';
import { fixture } from './helpers.ts';

describe('parseFootprintJson', () => {
  it('reads every sample of a --sample run with phys_footprint per PID', () => {
    const ticks = parseFootprintJson(fixture('footprint-sample-3proc.json.txt'));
    expect(ticks).toHaveLength(30);
    const first = ticks?.[0];
    expect(first?.byPid.get(49271)).toBe(35602912);
    // wall_time_s counts from 2001-01-01Z; the fixture's first sample is 2026-12-02T16:23:43.352+02:00.
    expect(
      Math.abs((first?.wallMs ?? 0) - Date.parse('2026-12-02T16:23:43.352+02:00')),
    ).toBeLessThan(1);
  });

  it('reads a one-shot snapshot', () => {
    const [tick] = parseFootprintJson(fixture('footprint-oneshot.json.txt')) ?? [];
    expect(tick === undefined ? [] : [...tick.byPid]).toEqual([
      [50102, 631194464],
      [50103, 26935728],
      [50104, 1065200],
    ]);
  });

  it('prefers auxiliary.phys_footprint, falls back to footprint, skips neither', () => {
    const text = JSON.stringify({
      start_time: { date: '2026-01-01T00:00:00Z' },
      processes: [
        { pid: 1, footprint: 10, auxiliary: { phys_footprint: 20 } },
        { pid: 2, footprint: 30 },
        { pid: 3 },
      ],
    });
    const [tick] = parseFootprintJson(text) ?? [];
    expect(tick?.wallMs).toBe(Date.parse('2026-01-01T00:00:00Z'));
    expect(tick === undefined ? [] : [...tick.byPid]).toEqual([
      [1, 20],
      [2, 30],
    ]);
  });

  it('P0-48 AC1: keeps the lifetime peak per PID of real output', () => {
    const [tick] = parseFootprintJson(fixture('footprint-oneshot.json.txt')) ?? [];
    expect(tick === undefined ? [] : [...tick.peakByPid]).toEqual([
      [50102, 631194464],
      [50103, 26935728],
      [50104, 1097968],
    ]);
    expect(tick?.byPid.get(50104)).toBe(1065200);
  });

  it('P0-48 AC2: a missing or unusable peak is not in the map, the footprint stays', () => {
    const text = JSON.stringify({
      start_time: { date: '2026-01-01T00:00:00Z' },
      processes: [
        { pid: 1, auxiliary: { phys_footprint: 20 } },
        { pid: 2, auxiliary: { phys_footprint: 30, phys_footprint_peak: -1 } },
      ],
    });
    const [tick] = parseFootprintJson(text) ?? [];
    expect(tick?.peakByPid.size).toBe(0);
    expect(tick?.byPid.size).toBe(2);
  });

  it('returns null for text that is not JSON', () => {
    expect(parseFootprintJson('footprint: error')).toBeNull();
    expect(parseFootprintJson('')).toBeNull();
  });

  it('sums a tree and counts exited PIDs as zero', () => {
    const [tick] = parseFootprintJson(fixture('footprint-oneshot.json.txt')) ?? [];
    if (tick === undefined) throw new Error('no tick');
    expect(treeFootprint(tick, [50102, 50103, 50104, 99999])).toBe(631194464 + 26935728 + 1065200);
  });
});

describe('ps', () => {
  it('builds the process tree root first', () => {
    expect(processTree(49271, parsePsPairs(fixture('ps-pid-ppid.txt')))).toEqual([
      49271, 49273, 49274,
    ]);
    expect(processTree(89914, parsePsPairs(fixture('ps-pid-ppid.txt')))).toEqual([
      89914, 89924, 89931, 89932, 89939,
    ]);
  });

  it('keeps an unknown root alone and ignores malformed lines', () => {
    expect(processTree(7, parsePsPairs('garbage\n  1 0\n'))).toEqual([7]);
  });

  it('reads RSS in KiB as bytes', () => {
    expect([...parsePsRss(fixture('ps-rss-3proc.txt'))]).toEqual([
      [50102, 375568 * 1024],
      [50103, 4816 * 1024],
      [50104, 224 * 1024],
    ]);
  });
});

describe('parseTopMem', () => {
  it('reads the MEM column below the header block', () => {
    expect([...parseTopMem(fixture('top-3proc.txt'))]).toEqual([
      [50104, 1040 * 1024],
      [50103, 26 * 1024 ** 2],
      [50102, 602 * 1024 ** 2],
    ]);
  });

  it('accepts trend markers and returns nothing without a table', () => {
    expect([...parseTopMem('PID MEM\n 12 3G+\n 13 4K-\n')]).toEqual([
      [12, 3 * 1024 ** 3],
      [13, 4 * 1024],
    ]);
    expect(parseTopMem('Processes: 1 total\n').size).toBe(0);
  });
});

describe('P0-49: parseTopPurgeable', () => {
  const header = 'Processes: 951 total\n2026/12/26 10:00:00\n\n';

  it('keeps every sample of a running top apart', () => {
    const text = `${header}PID    PURG\n12     0B\n13     16K+\n${header}PID    PURG\n12     3M\n`;
    expect(parseTopPurgeable(text).map((table) => [...table])).toEqual([
      [
        [12, 0],
        [13, 16 * 1024],
      ],
      [[12, 3 * 1024 ** 2]],
    ]);
  });

  it('drops a last line that top did not finish, and reads no other column', () => {
    expect(parseTopPurgeable('PID PURG\n12 3M\n13 20').map((table) => [...table])).toEqual([
      [[12, 3 * 1024 ** 2]],
    ]);
    expect(parseTopPurgeable(fixture('top-3proc.txt'))).toEqual([]);
    expect(parseTopPurgeable('')).toEqual([]);
  });
});

describe('system parsers', () => {
  const sysctl = fixture('sysctl-swap-pressure.txt');

  it('reads used swap with and without the sysctl name', () => {
    expect(parseSwapUsage(sysctl)).toBe(Math.round(10406.81 * 1024 ** 2));
    expect(parseSwapUsage('total = 0.00M  used = 0.00M  free = 0.00M')).toBe(0);
    expect(parseSwapUsage('')).toBeNull();
  });

  it('maps the kernel pressure level', () => {
    expect(parsePressureLevel(sysctl)).toBe('warn');
    expect(parsePressureLevel('1\n')).toBe('normal');
    expect(parsePressureLevel('4')).toBe('critical');
    expect(parsePressureLevel('3')).toBeNull();
    expect(parsePressureLevel('')).toBeNull();
  });

  it('reads the compressor size from vm_stat', () => {
    expect(parseVmStat(fixture('vm_stat.txt'))).toEqual({
      pageSize: 16384,
      compressedBytes: 749829 * 16384,
      freeBytes: 10661 * 16384,
      purgeableBytes: 16 * 16384,
      counters: { pageIns: 57785675, pageOuts: 41477, swapIns: 2146143, swapOuts: 2922514 },
    });
    expect(parseVmStat('Pages free: 1.')).toBeNull();
  });

  it('P0-49: a missing line costs only its own value', () => {
    const text = fixture('vm_stat.txt');
    const without = (line: string) => parseVmStat(text.replace(`\n${line}`, '\nRenamed'));
    expect(without('Pages free')).toMatchObject({ freeBytes: null, purgeableBytes: 16 * 16384 });
    expect(without('Pages purgeable')).toMatchObject({ purgeableBytes: null });
    for (const line of ['Pageins', 'Pageouts', 'Swapins', 'Swapouts']) {
      const vm = without(line);
      expect(vm?.counters, line).toBeNull();
      expect(vm?.compressedBytes, line).toBe(749829 * 16384);
    }
  });

  it('reads resident pages from vmtouch (synthetic fixture)', () => {
    expect(parseVmtouch(fixture('vmtouch-synthetic.txt'), 16384)).toBe(348 * 16384);
    expect(parseVmtouch('vmtouch: no such file', 16384)).toBeNull();
  });

  it('reads real vmtouch 1.3.1 output of a non-resident 1.1 GB file as 0 bytes', () => {
    expect(parseVmtouch(fixture('vmtouch-1.3.1-not-resident.txt'), 16384)).toBe(0);
  });

  it('treats 0/0 pages (file skipped by vmtouch) as unknown, not as 0 bytes', () => {
    expect(parseVmtouch('  Resident Pages: 0/0  0/0  0%\n', 16384)).toBeNull();
  });
});
