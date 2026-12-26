// What only the system frameworks report: Low Power Mode, the thermal state and Metal's
// working-set limit. Read with `osascript` (JavaScript for Automation), so no native code and
// no root. `thermalState` is the current state; `pmset -g therm` shows recorded warnings only
// and stays as the fallback.
import { parsePmsetTherm, parseSystemFacts, type SystemFacts } from './parse.ts';
import { runCommand, type RunCommand } from './run.ts';

const OSASCRIPT = '/usr/bin/osascript';

// Each value is read on its own: one that fails is `null` and does not lose the others.
const SCRIPT_HEAD = [
  "ObjC.import('Foundation');",
  'const read = (get) => { try { return get() ?? null; } catch (error) { return null; } };',
  'const info = $.NSProcessInfo.processInfo;',
  'const thermalState = read(() => Number(info.thermalState));',
];

const FACTS_SCRIPT = [
  ...SCRIPT_HEAD,
  'const lowPowerMode = read(() => info.isLowPowerModeEnabled);',
  'const gpuWorkingSetBytes = read(() => {',
  "  ObjC.import('Metal');",
  '  return Number($.MTLCreateSystemDefaultDevice().recommendedMaxWorkingSetSize);',
  '});',
  'JSON.stringify({ lowPowerMode, thermalState, gpuWorkingSetBytes });',
].join('\n');

/** The in-run script leaves Metal alone: a probe must not open the GPU next to the engine. */
const THERMAL_SCRIPT = [...SCRIPT_HEAD, 'JSON.stringify({ thermalState });'].join('\n');

async function runScript(run: RunCommand, script: string): Promise<SystemFacts> {
  const result = await run(OSASCRIPT, ['-l', 'JavaScript', '-e', script]);
  return parseSystemFacts(result.status === 'ok' ? result.stdout : '');
}

/** All three values from one `osascript` call; each is `null` when it could not be read. */
export function readSystemFacts(run: RunCommand): Promise<SystemFacts> {
  return runScript(run, FACTS_SCRIPT);
}

/** The fallback source: `nominal`, `warning-<level>` or `unknown`. */
export async function readPmsetThermal(run: RunCommand): Promise<string> {
  const result = await run('/usr/bin/pmset', ['-g', 'therm']);
  return result.status === 'ok' ? parsePmsetTherm(result.stdout) : 'unknown';
}

/** The tools are read at most this often during a run. */
export const THERMAL_INTERVAL_MS = 5000;

export type ThermalProbeOptions = {
  readonly run?: RunCommand;
  /** Monotonic milliseconds. */
  readonly now?: () => number;
};

/**
 * The in-run thermal probe: same sources and same order as `probeHost`. A call within
 * `THERMAL_INTERVAL_MS` of the last read gets that read's state and starts no process.
 */
export function createThermalProbe(options: ThermalProbeOptions = {}): () => Promise<string> {
  const run = options.run ?? runCommand;
  const now = options.now ?? (() => performance.now());
  let last: { readonly at: number; readonly state: Promise<string> } | undefined;
  const read = async () =>
    (await runScript(run, THERMAL_SCRIPT)).thermal ?? (await readPmsetThermal(run));
  return () => {
    const at = now();
    if (last === undefined || at - last.at >= THERMAL_INTERVAL_MS) last = { at, state: read() };
    return last.state;
  };
}

/** The in-run probe of this process. */
export const probeThermal: () => Promise<string> = createThermalProbe();
