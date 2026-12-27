import { constants } from 'node:fs';
import { modelFiles } from '../record/index.ts';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import {
  benchRecordSchema,
  benchWorkloadNameSchema,
  verifySeal,
  versionCheckSchema,
  BENCH_RECORD_ID_OMIT,
  type BenchRecord,
} from '@memfit/contracts';
import {
  checkVersion,
  expandRecipe,
  loadRecipe,
  probeVersion,
  usedPlaceholders,
  versionRangeReason,
} from '@memfit/recipes';
import { z } from 'zod';
import { missingResidencyTool } from '../phases/cache/residency.ts';
import { inspectBallast } from '../phases/cache/ballast.ts';
import { realBallastTools } from '../phases/cache/tools.ts';
import { ballastRunDir, findOrphans, realSweepTools, type Orphan } from '../phases/cache/sweep.ts';
import { checkPreflight } from '../phases/validity/index.ts';
import { DEFAULT_WORKLOADS, fitsContext, promptTarget, WORKLOADS } from '../workloads/index.ts';
import { freeLoopbackPort } from './engine.ts';
import type { BenchCollaborators } from './index.ts';
import {
  CACHE_STATES,
  engineCap,
  engineOptions,
  unusedCapReason,
  type BenchFlags,
} from './types.ts';

const toolSchema = z.strictObject({ found: z.boolean(), version: z.string().nullable() });
const bytes = z.number().nonnegative().nullable();
export const dryRunSchema = z.strictObject({
  recipeId: z.string(),
  status: z.enum(['valid', 'INVALID']),
  reasons: z.array(z.string()),
  tools: z.strictObject({ engine: toolSchema, vmtouch: toolSchema, llamaServer: toolSchema }),
  /** The probed engine version against the recipe's `versions` (P0-30). */
  versions: z.strictObject({ range: z.string(), check: versionCheckSchema }),
  ballast: z
    .strictObject({
      targetBytes: bytes,
      wireLimitBytes: bytes,
      fillerBytes: bytes,
      wireCheck: z.enum(['pass', 'fail', 'unknown', 'unneeded']),
    })
    .nullable(),
  /** Ballast files left in the run directory and the processes naming them (P0-31). */
  orphans: z.array(
    z.strictObject({
      path: z.string(),
      bytes: z.number().int().nonnegative(),
      pids: z.array(z.number().int().positive()),
    }),
  ),
  workloads: z.array(
    z.strictObject({
      name: benchWorkloadNameSchema,
      cache: z.enum(CACHE_STATES),
      skip: z.boolean(),
      argv: z.array(z.string()),
      estimateMs: z.number().nonnegative().nullable(),
    }),
  ),
  /**
   * The sizing pass before the first pre-flight (P0-32): the sized workloads that will run and
   * the pass's time from an earlier record of the model (null without one).
   */
  sizing: z.strictObject({
    workloads: z.array(benchWorkloadNameSchema),
    estimateMs: z.number().nonnegative().nullable(),
  }),
});
export type DryRunPlan = z.infer<typeof dryRunSchema>;

async function executable(file: string) {
  const paths = file.includes('/')
    ? [file]
    : (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, file));
  for (const path of paths) {
    try {
      await access(path, constants.X_OK);
      if ((await stat(path)).isFile()) return true;
    } catch {
      /* Continue the PATH search. */
    }
  }
  return false;
}

/** Ignore partial writes and unrelated JSON. Only sealed records can supply timings. */
export async function readRecords(out: string): Promise<BenchRecord[]> {
  const files = await readdir(out, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const records: BenchRecord[] = [];
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith('.json')) continue;
    try {
      const record = benchRecordSchema.parse(
        JSON.parse(await readFile(join(out, file.name), 'utf8')),
      );
      const seal = verifySeal(record, { omit: BENCH_RECORD_ID_OMIT });
      if (seal.idOk && seal.hashOk) records.push(record);
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    }
  }
  return records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

const defaults = {
  loadRecipe,
  probeVersion,
  executable,
  port: freeLoopbackPort,
  ballast: realBallastTools,
  records: readRecords,
  /** Lists orphaned ballast; never signals a process or removes a file. */
  orphans: (runDir: string): Promise<readonly Orphan[]> => findOrphans(runDir, realSweepTools()),
};

export async function dryRun(
  flags: BenchFlags,
  c: BenchCollaborators,
  tools = defaults,
): Promise<DryRunPlan> {
  const host = await c.probeHost();
  const modelPath = resolve(flags.model);
  const recipe = await tools.loadRecipe(resolve(flags.recipe));
  const capMib = engineCap(flags);
  const argv = expandRecipe(recipe, {
    model: modelPath,
    ctx: flags.ctx,
    port: await tools.port(),
    ...(capMib === undefined ? {} : { capMib }),
  }).argv;
  const { cwd } = engineOptions(flags);
  const program = argv[0] ?? '';
  // A program without a slash comes from the PATH; a relative one from the engine directory.
  const engineFound = await tools.executable(
    cwd !== undefined && program.includes('/') ? resolve(cwd, program) : program,
  );
  const engine = {
    found: engineFound,
    version: engineFound ? await tools.probeVersion(recipe, engineOptions(flags)) : null,
  };
  const version = async (file: string | null, args: string[], pattern: string) => ({
    found: file !== null,
    version:
      file === null
        ? null
        : await tools.probeVersion({ ...recipe, versionProbe: { argv: [file, ...args], pattern } }),
  });
  const vmtouch = await version(host.tools.vmtouch, ['-h'], 'vmtouch\\s+v?([0-9.]+)');
  const llamaServer = await version(host.tools.llamaServer, ['--version'], 'version: (\\S+)');
  const names = flags.workloads ?? DEFAULT_WORKLOADS;
  const freeBytes = c.freeMemory();
  const preflight = checkPreflight({
    flags,
    host,
    modelPath,
    workload: names[0] ?? 'sustained',
    cacheState: flags.cache ?? 'warm',
    loadAvg1: c.loadAvg1(),
    freeBytes,
  });
  const reasons = [...preflight.reasons];
  if (!engineFound) reasons.push('engine binary missing: ' + argv[0]);
  const versionCheck = checkVersion(engine.version, recipe.versions);
  if (versionCheck === 'out-of-range')
    reasons.push(versionRangeReason(engine.version ?? 'unknown', recipe.versions));
  if (flags.capMib !== undefined && !usedPlaceholders(recipe).includes('capMib'))
    reasons.push(unusedCapReason(recipe.id, flags.capMib));
  const history = (await tools.records(flags.out)).filter((r) => r.engine.recipeId === recipe.id);
  let sha: string | undefined;
  try {
    for (const { file } of (await modelFiles(modelPath)).files) await access(file, constants.R_OK);
    if (history.length) sha = (await c.describeModel(modelPath)).sha256;
  } catch (error) {
    reasons.push('model unreadable: ' + (error instanceof Error ? error.message : modelPath));
  }
  let ballast: DryRunPlan['ballast'] = null;
  if (flags.enforcedGb !== undefined) {
    const { target, wireLimit, plan, reason, wireCheck } = await inspectBallast(
      flags.enforcedGb,
      host,
      tools.ballast(),
    );
    ballast = {
      targetBytes: target,
      wireLimitBytes: wireLimit,
      fillerBytes: target === null ? null : (plan?.totalBytes ?? 0),
      wireCheck,
    };
    if (reason) reasons.push(reason);
  }
  // Listed only: the run removes them once it holds the lock.
  const orphans = await tools.orphans(ballastRunDir(c.lockPath));
  const workloads = names.map((name) => {
    const cache = flags.cache ?? WORKLOADS[name].defaultCache;
    const skip = !fitsContext(WORKLOADS[name], flags.ctx);
    if (!skip && (cache === 'cold' || cache === 'reference') && !vmtouch.found)
      reasons.push(name + ': ' + missingResidencyTool(cache));
    const timing = history.find((r) => r.model.sha256 === sha && r.workload.name === name)?.timing;
    return {
      name,
      cache,
      skip,
      argv,
      estimateMs: !skip && timing ? timing.engineStartMs + timing.workloadMs : null,
    };
  });
  const sized = workloads
    .filter((row) => !row.skip && promptTarget(WORKLOADS[row.name]) !== null)
    .map((row) => row.name);
  const sizingMs = history.find((r) => r.model.sha256 === sha && r.timing.sizingMs !== undefined)
    ?.timing.sizingMs;
  return dryRunSchema.parse({
    recipeId: recipe.id,
    status: reasons.length ? 'INVALID' : 'valid',
    reasons,
    tools: { engine, vmtouch, llamaServer },
    versions: { range: recipe.versions, check: versionCheck },
    ballast,
    orphans,
    workloads,
    sizing: { workloads: sized, estimateMs: sized.length === 0 ? 0 : (sizingMs ?? null) },
  });
}

export function formatDryRun(plan: DryRunPlan, json = false): string {
  if (json) return JSON.stringify(plan) + '\n';
  const lines = [
    `Preflight ${plan.recipeId}: ${plan.status}`,
    ...plan.reasons.map((reason) => '- ' + reason),
  ];
  for (const [name, tool] of Object.entries(plan.tools))
    lines.push(
      name + ': ' + (tool.found ? (tool.version ?? 'found (unknown version)') : 'missing'),
    );
  lines.push(`Recipe versions: ${plan.versions.range} (${plan.versions.check})`);
  const b = plan.ballast;
  if (b)
    lines.push(
      `Ballast: ${b.targetBytes ?? 'unknown'} bytes, filler ${b.fillerBytes ?? 'unknown'} bytes, wire limit ${b.wireLimitBytes ?? 'unknown'} bytes (${b.wireCheck})`,
    );
  lines.push(
    plan.orphans.length === 0
      ? 'Orphaned ballast: none'
      : `Orphaned ballast (the run removes it): ${plan.orphans.length}`,
  );
  for (const orphan of plan.orphans)
    lines.push(
      `- ${orphan.path} ${orphan.bytes} bytes` +
        (orphan.pids.length === 0 ? ', no process' : `, PID ${orphan.pids.join(', ')}`),
    );
  if (plan.sizing.workloads.length > 0)
    lines.push(
      `sizing pass (${plan.sizing.workloads.join(', ')}) ${plan.sizing.estimateMs === null ? 'unknown' : plan.sizing.estimateMs + ' ms'}`,
    );
  for (const row of plan.workloads) {
    lines.push(
      `${row.skip ? 'skip' : 'run'} ${row.name} [${row.cache}] ${row.estimateMs === null ? 'unknown' : row.estimateMs + ' ms'}`,
      '  ' + JSON.stringify(row.argv),
    );
  }
  return lines.join('\n') + '\n';
}
