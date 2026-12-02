import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  defaultWireLimitBytes,
  macClass,
  parseIoregGpu,
  parsePmsetBatt,
  parsePmsetTherm,
  parseSwapUsed,
  parseSwVers,
  parseSysctlValues,
  sysctlInt,
} from './parse.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const GIB = 1024 ** 3;

describe('hardware parsers (recorded on an M5, 24 GB, macOS 27.0.1)', () => {
  it('reads sysctl name: value lines', () => {
    const values = parseSysctlValues(fixture('sysctl-hw.txt'));
    expect(values.get('machdep.cpu.brand_string')).toBe('Apple M5');
    expect(sysctlInt(values, 'hw.memsize')).toBe(24 * GIB);
    expect(sysctlInt(values, 'hw.perflevel0.physicalcpu')).toBe(4);
    expect(sysctlInt(values, 'hw.perflevel1.physicalcpu')).toBe(6);
    expect(sysctlInt(values, 'iogpu.wired_limit_mb')).toBe(0);
    expect(sysctlInt(values, 'machdep.cpu.brand_string')).toBeNull();
    expect(sysctlInt(values, 'absent')).toBeNull();
    expect(parseSwapUsed(values.get('vm.swapusage') ?? '')).toBe(Math.round(13741.06 * 1024 ** 2));
    expect(parseSwapUsed('')).toBeNull();
  });

  it('reads the macOS version and build', () => {
    expect(parseSwVers(fixture('sw_vers.txt'))).toBe('27.0.1 (26A434)');
    expect(parseSwVers('ProductVersion: 15.1')).toBe('15.1');
    expect(parseSwVers('')).toBeNull();
  });

  it('reads the power source', () => {
    expect(parsePmsetBatt(fixture('pmset-batt.txt'))).toBe('ac');
    expect(parsePmsetBatt("Now drawing from 'Battery Power'\n")).toBe('battery');
    expect(parsePmsetBatt('')).toBeNull();
  });

  it('reads the thermal state', () => {
    expect(parsePmsetTherm(fixture('pmset-therm.txt'))).toBe('nominal');
    expect(parsePmsetTherm('Thermal warning level: 2')).toBe('warning-2');
    expect(parsePmsetTherm('')).toBe('unknown');
  });

  it('reads the Metal device and GPU cores from ioreg', () => {
    expect(parseIoregGpu(fixture('ioreg-agx.txt'))).toEqual({ model: 'Apple M5', gpuCores: 10 });
    expect(parseIoregGpu('')).toEqual({ model: null, gpuCores: null });
  });

  it('builds macClass and the default wire limit', () => {
    expect(macClass('Apple M5', 24 * GIB)).toBe('M5-24GB');
    expect(macClass('Apple M4 Pro', 48 * GIB)).toBe('M4-Pro-48GB');
    expect(macClass('', 16 * GIB)).toBe('unknown-16GB');
    expect(defaultWireLimitBytes(24 * GIB)).toBe(16 * GIB);
    expect(defaultWireLimitBytes(64 * GIB)).toBe(48 * GIB);
  });
});
