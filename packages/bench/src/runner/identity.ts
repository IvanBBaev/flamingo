import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, resolve } from 'node:path';
import { canonicalSha256, type BenchRecord, type HostReport, type Recipe } from '@memfit/contracts';
import { describeModel } from '../record/index.ts';
import {
  promptSha256,
  promptTarget,
  workloadPrompts,
  WORKLOADS,
  type WorkloadName,
} from '../workloads/index.ts';
import { engineCap, type BenchFlags } from './types.ts';
import type { EngineSession } from './index.ts';

export async function buildIdentity(recipe: Recipe, cwd = process.cwd()) {
  const [command, ...args] = recipe.launch.argv;
  if (!command) throw new Error('Empty launch command');
  const path = recipe.launch.env?.['PATH'] ?? process.env['PATH'] ?? '';
  const dirs = command.includes('/') ? [''] : path.split(delimiter);
  let executableSha256: string | null = null;
  for (const dir of dirs) {
    const file = resolve(cwd, dir, command);
    try {
      await access(file, constants.X_OK);
      if (!(await stat(file)).isFile()) continue;
    } catch {
      continue;
    }
    executableSha256 = (await describeModel(file)).sha256;
    break;
  }
  const scripts: string[] = [];
  for (const arg of args) {
    if (!arg.startsWith('-') && !arg.includes('${') && /\.(?:[cm]?js|py|sh)$/.test(arg)) {
      scripts.push((await describeModel(resolve(cwd, arg))).sha256);
    }
  }
  return { recipeSha256: canonicalSha256(recipe), executableSha256, scripts, argv: args };
}

function setting(argv: readonly string[], ...names: string[]) {
  let value = 'engine-default';
  for (const [i, arg] of argv.entries()) {
    if (names.includes(arg)) value = argv[i + 1] ?? 'missing';
    else if (names.some((name) => arg.startsWith(name + '=')))
      value = arg.slice(arg.indexOf('=') + 1);
  }
  return value;
}

/** Only stable hardware and OS properties enter the fingerprint. No host names or serials. */
export function configuration(
  flags: BenchFlags,
  session: EngineSession,
  host: HostReport,
  modelSha256: string,
  name: WorkloadName,
): NonNullable<BenchRecord['configuration']> {
  const { chip, cores, memBytes, wireLimitBytes, macos } = host;
  const spec = WORKLOADS[name];
  const cache = flags.cache ?? spec.defaultCache;
  const argv = session.build?.argv ?? [];
  const fields = {
    method: 'bench/3',
    machineSha256: canonicalSha256({ chip, cores, memBytes, wireLimitBytes, macos }),
    recipeId: session.recipeId,
    version: session.version ?? 'unknown',
    recipeSha256: session.build?.recipeSha256 ?? null,
    executableSha256: session.build?.executableSha256 ?? null,
    scripts: session.build?.scripts ?? [],
    modelSha256,
    // The GGUF embeds the tokenizer. External overrides are covered by the recipe digest.
    tokenizerSha256: modelSha256,
    ctx: flags.ctx,
    batch: setting(argv, '-b', '--batch-size'),
    microbatch: setting(argv, '-ub', '--ubatch-size'),
    kvK: setting(argv, '-ctk', '--cache-type-k'),
    kvV: setting(argv, '-ctv', '--cache-type-v'),
    offload: setting(argv, '-ngl', '--gpu-layers', '--n-gpu-layers'),
    cache,
    capMib: engineCap(flags) ?? null,
    enforcedGb: flags.enforcedGb ?? null,
    workload: name,
    maxTokens: spec.maxTokens,
    repetitions: flags.reps,
    parity: flags.parity,
    // The prompts at their nominal size: the identity is known before the sizing pass runs.
    promptSha256: promptSha256(workloadPrompts(spec, flags.reps, cache)),
    promptTarget: promptTarget(spec),
  };
  return { ...fields, id: canonicalSha256(fields) };
}
