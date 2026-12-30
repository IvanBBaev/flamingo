import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalSha256, type BenchRecord } from '@memfit/contracts';
import { readFailures, redactHome } from '../record/index.ts';
import { compareRecords, type ComparedPair } from '../record/report/compare.ts';
import type { WorkloadName } from '../workloads/index.ts';
import { readRecords } from './dry-run.ts';
import { configuration } from './identity.ts';
import type { BenchCollaborators, EngineSession } from './index.ts';
import { matrixSchema, runMatrix } from './matrix.ts';
import { engineOptions, type BenchFlags } from './types.ts';

type Configuration = NonNullable<BenchRecord['configuration']>;
/** The engine build a row was measured with. */
export type EngineBuild = Pick<Configuration, 'version' | 'executableSha256'>;

/** What tells two builds of one engine apart; every other field is a setting of the cell. */
const BUILD_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'version',
  'recipeSha256',
  'executableSha256',
  'scripts',
]);

export type RecheckOptions = {
  /** Directory with the rows to check. */
  readonly dir: string;
  /** Where the new rows go; default: `dir`, so that the next recheck finds them. */
  readonly out?: string;
  /** Recipe files used, by recipe id, in place of the ones the rows name. */
  readonly recipes?: readonly string[];
  /** Engine directory of every recipe, in place of the ones the rows name. */
  readonly engineDir?: string;
  /** The path of the model with this digest; null when there is none. */
  readonly findModel: (model: BenchRecord['model']) => Promise<string | null>;
};

type Cell = Omit<BenchFlags, 'out' | 'workloads'>;

/** One configuration of the directory, by its newest valid row. */
export type RecheckRow = {
  readonly record: BenchRecord;
  /** The installed build; null when it could not be read. */
  readonly installed: EngineBuild | null;
} & (
  | { readonly status: 'current' }
  | { readonly status: 'skipped'; readonly reason: string }
  | { readonly status: 'run'; readonly cell: Cell }
);

export type RecheckPlan = { readonly out: string; readonly rows: readonly RecheckRow[] };

/** `not-measured`: no new row, or no valid one. `skipped`: the cell could not be rebuilt. */
export type RecheckStatus =
  'current' | 'skipped' | 'planned' | 'ok' | 'regression' | 'not-measured';

export type RecheckResult = {
  readonly status: RecheckStatus;
  /** Short id of the old row, as `--compare` prints it. */
  readonly before: string;
  readonly after: string | null;
  readonly recipeId: string;
  readonly model: string;
  readonly workload: WorkloadName;
  readonly ctx: number | null;
  readonly cache: string;
  readonly enforcedGb: number | null;
  readonly capMib: number | null;
  readonly was: EngineBuild | null;
  readonly now: EngineBuild | null;
  /** What got worse, or why there is no answer. */
  readonly reasons: readonly string[];
  /** The bench or the engine failed in this cell; not set for an INVALID row. */
  readonly failed?: true;
  readonly comparison?: ComparedPair;
};

const buildOf = ({ version, executableSha256 }: EngineBuild): EngineBuild => ({
  version,
  executableSha256,
});

const settings = (c: Configuration) =>
  Object.fromEntries(Object.entries(c).filter(([name]) => !BUILD_FIELDS.has(name)));

const settingsKey = (c: Configuration) => canonicalSha256(settings(c));

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The flags that a configuration does not hold: files and directories of the machine. */
function recordedFlags(record: BenchRecord, home: string) {
  const { values } = parseArgs({
    args: record.command.slice(2),
    strict: false,
    options: {
      recipe: { type: 'string' },
      'engine-dir': { type: 'string' },
      'require-enforced': { type: 'boolean' },
    },
  });
  // Records name the home directory `~`.
  const file = (value: unknown) =>
    typeof value === 'string' ? value.replace(/^~(?=\/|$)/, () => home) : undefined;
  return {
    recipe: file(values.recipe),
    engineDir: file(values['engine-dir']),
    requireEnforced: values['require-enforced'] === true,
  };
}

/** The newest valid row of each configuration, whatever engine build measured it. */
function newestRows(records: readonly BenchRecord[]): BenchRecord[] {
  const rows = new Map<string, BenchRecord>();
  // `readRecords` returns the newest first.
  for (const record of records) {
    if (record.validity.status !== 'valid') continue;
    const key = record.configuration ? settingsKey(record.configuration) : record.id;
    if (!rows.has(key)) rows.set(key, record);
  }
  return [...rows.values()];
}

/** Compares the rows of a directory with the installed engines. Starts no engine. */
export async function planRecheck(
  options: RecheckOptions,
  c: BenchCollaborators,
): Promise<RecheckPlan> {
  const sessions = new Map<string, Promise<EngineSession>>();
  const open = (recipe: string, engineDir: string | undefined) => {
    const key = JSON.stringify([recipe, engineDir]);
    const found =
      sessions.get(key) ??
      c.openEngine(resolve(recipe), engineOptions(engineDir === undefined ? {} : { engineDir }));
    sessions.set(key, found);
    return found;
  };
  const given = new Map<string, string>();
  for (const recipe of options.recipes ?? [])
    given.set((await open(recipe, options.engineDir)).recipeId, recipe);

  const rows: RecheckRow[] = [];
  for (const record of newestRows(await readRecords(options.dir))) {
    const skip = (reason: string, installed: EngineBuild | null = null) =>
      rows.push({ record, installed, status: 'skipped', reason: redactHome(reason, c.home) });
    const old = record.configuration;
    if (!old) {
      skip('the row does not hold its configuration; it is older than this check');
      continue;
    }
    const recorded = recordedFlags(record, c.home);
    const recipe = given.get(old.recipeId) ?? recorded.recipe;
    const engineDir = options.engineDir ?? recorded.engineDir;
    if (recipe === undefined) {
      skip('the row does not name its recipe file; pass it with --recipe');
      continue;
    }
    let session: EngineSession;
    try {
      session = await open(recipe, engineDir);
    } catch (error) {
      skip(`cannot open the engine (--recipe and --engine-dir replace it): ${messageOf(error)}`);
      continue;
    }
    if (session.recipeId !== old.recipeId) {
      skip(`${recipe} is now recipe ${session.recipeId}; pass ${old.recipeId} with --recipe`);
      continue;
    }
    if (!session.version || !session.build?.executableSha256) {
      skip(`no installed engine found for recipe ${old.recipeId}; see --engine-dir`);
      continue;
    }
    const installed: EngineBuild = {
      version: session.version,
      executableSha256: session.build.executableSha256,
    };
    if (old.version === installed.version && old.executableSha256 === installed.executableSha256) {
      rows.push({ record, installed, status: 'current' });
      continue;
    }
    const cap = old.enforcedGb === null ? null : Math.round(old.enforcedGb * 1024);
    const cell: Cell = {
      recipe,
      model: '',
      ctx: old.ctx,
      reps: old.repetitions,
      cache: old.cache,
      parity: old.parity,
      ...(engineDir === undefined ? {} : { engineDir }),
      ...(old.enforcedGb === null ? {} : { enforcedGb: old.enforcedGb }),
      // `--enforced` sets the engine cap too; only another cap was given by itself.
      ...(old.capMib === null || old.capMib === cap ? {} : { capMib: old.capMib }),
      ...(recorded.requireEnforced && old.enforcedGb !== null ? { requireEnforced: true } : {}),
    };
    // A build is judged on the same cell only: another Mac, method or batch size is not one.
    const flags = { ...cell, out: options.dir };
    const host = await c.probeHost();
    const next = settings(configuration(flags, session, host, old.modelSha256, old.workload));
    const changed = Object.entries(settings(old))
      .filter(([name, value]) => next[name] !== value)
      .map(([name]) => name);
    if (changed.length > 0) {
      skip(`not comparable any more, changed since: ${changed.join(', ')}`, installed);
      continue;
    }
    const model = await options.findModel(record.model);
    if (model === null) {
      skip(
        `model ${record.model.file} (sha256 ${old.modelSha256.slice(0, 12)}) is not in the ` +
          'store; pass it with --model',
        installed,
      );
      continue;
    }
    rows.push({ record, installed, status: 'run', cell: { ...cell, model } });
  }
  return { out: options.out ?? options.dir, rows };
}

function resultOf(row: RecheckRow, status: RecheckStatus, more: Partial<RecheckResult> = {}) {
  const { record, installed } = row;
  const old = record.configuration;
  return {
    status,
    before: record.id.slice(0, 12),
    after: null,
    recipeId: record.engine.recipeId,
    model: record.model.file,
    workload: record.workload.name,
    ctx: old?.ctx ?? null,
    cache: record.cache.state,
    enforcedGb: old?.enforcedGb ?? null,
    capMib: old?.capMib ?? null,
    was: old ? buildOf(old) : null,
    now: installed,
    reasons: row.status === 'skipped' ? [row.reason] : [],
    ...more,
  } satisfies RecheckResult;
}

/** The plan as results: nothing was measured yet. */
export function previewRecheck(plan: RecheckPlan): RecheckResult[] {
  return plan.rows.map((row) => resultOf(row, row.status === 'run' ? 'planned' : row.status));
}

const pct = (value: number | null) =>
  value === null ? '?' : `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;

/** What got worse. `compareRecords` also fails on a row that got faster; that is no regression. */
function regressions(pair: ComparedPair): string[] {
  return pair.failed.flatMap((name) => {
    switch (name) {
      case 'speed': {
        const worse = pair.unit === 'ms' ? (pair.deltaPct ?? 1) > 0 : (pair.deltaPct ?? -1) < 0;
        return worse ? [`speed ${pct(pair.deltaPct)} (${pair.unit})`] : [];
      }
      case 'memory':
        return [`peak memory ${pct(pair.peakCp6Bytes.deltaPct)}`];
      case 'ttft':
        return [`time to first token ${pct(pair.ttftP50Ms.deltaPct)}`];
      case 'inter-token':
        return [`time between tokens ${pct(pair.interTokenMedianMs.deltaPct)}`];
      case 'unpaired':
        return [];
    }
  });
}

/** Puts the new row of a configuration next to the old one, memory included. */
export function compareRecheck(row: RecheckRow, after: BenchRecord): RecheckResult {
  const id = { after: after.id.slice(0, 12) };
  if (after.validity.status !== 'valid')
    return resultOf(row, 'not-measured', {
      ...id,
      reasons: ['the new row is INVALID', ...after.validity.reasons],
    });
  const { pairs } = compareRecords([row.record], [after], undefined, 'cross-build');
  const [pair] = pairs;
  if (pairs.length !== 1 || !pair)
    return resultOf(row, 'not-measured', {
      ...id,
      reasons: ['the new row is valid, but it did not measure the same prompt or budget'],
    });
  const reasons = regressions(pair);
  return resultOf(row, reasons.length ? 'regression' : 'ok', { ...id, reasons, comparison: pair });
}

/**
 * Measures every `run` row of the plan again, as one matrix, and compares it with the old one. A
 * cell that fails does not stop the others. After an interrupt the rows that were measured are
 * still compared: they are in the directory by then, so the next recheck takes them for current.
 */
export async function runRecheck(
  plan: RecheckPlan,
  c: BenchCollaborators,
  options: Pick<
    NonNullable<Parameters<typeof runMatrix>[2]>,
    'wait' | 'retryCrashed' | 'signal' | 'keepAwake'
  > = {},
): Promise<RecheckResult[]> {
  const cells = new Map<string, Cell & { workloads: WorkloadName[] }>();
  const cellKeys = new Map<RecheckRow, string>();
  for (const row of plan.rows) {
    if (row.status !== 'run') continue;
    const key = canonicalSha256(row.cell);
    const cell = cells.get(key) ?? { ...row.cell, workloads: [] };
    cell.workloads.push(row.record.workload.name);
    cells.set(key, cell);
    cellKeys.set(row, key);
  }
  if (cells.size === 0) return previewRecheck(plan);

  const matrix = matrixSchema.parse({ out: plan.out, cells: [...cells.values()] });
  const earlier = new Set((await readFailures(plan.out)).map(({ path }) => path));
  const measured = new Map<string, BenchRecord>();
  const writeRecord: typeof c.writeRecord = async (dir, record) => {
    const file = await c.writeRecord(dir, record);
    if (record.configuration) measured.set(settingsKey(record.configuration), record);
    return file;
  };
  let errors = new Map<string, string>();
  try {
    const summaries = await runMatrix(matrix, { ...c, writeRecord }, { ...options, fresh: true });
    const keys = [...cells.keys()];
    errors = new Map(summaries.flatMap((s) => (s.error ? [[keys[s.index]!, s.error]] : [])));
  } catch (error) {
    if (!options.signal?.aborted) throw error;
    errors = new Map([...cells.keys()].map((key) => [key, 'interrupted']));
  }
  const deaths = (await readFailures(plan.out)).filter(({ path }) => !earlier.has(path));
  return plan.rows.map((row) => {
    if (row.status !== 'run') return resultOf(row, row.status);
    const key = settingsKey(row.record.configuration!);
    const after = measured.get(key);
    if (after) return compareRecheck(row, after);
    const death = deaths.find(({ document }) => settingsKey(document.configuration) === key);
    const reason = death
      ? `${death.document.reasons[0]}, see ${redactHome(death.path, c.home)}`
      : (errors.get(cellKeys.get(row)!) ?? 'no new row was written');
    return resultOf(row, 'not-measured', { reasons: [reason], failed: true });
  });
}

const buildText = (build: EngineBuild | null, other: EngineBuild | null) => {
  if (!build) return '?';
  // Two builds can carry the same version; the digest of the executable tells them apart.
  if (build.version !== other?.version) return build.version;
  return `${build.version} (${build.executableSha256?.slice(0, 12) ?? 'unknown executable'})`;
};

/** One line per configuration and a closing count. */
export function formatRecheck(results: readonly RecheckResult[]): string {
  const lines = results.map((r) => {
    const cap =
      r.enforcedGb !== null
        ? ` enforced ${r.enforcedGb} GB`
        : r.capMib !== null
          ? ` cap ${r.capMib} MiB`
          : '';
    const build =
      r.status === 'current'
        ? buildText(r.now, null)
        : `${buildText(r.was, r.now)} → ${buildText(r.now, r.was)}`;
    const ids = r.after === null ? r.before : `${r.before} → ${r.after}`;
    const status = { current: 'current', planned: 'would run', ok: 'no regression' };
    const word =
      r.status in status
        ? status[r.status as keyof typeof status]
        : r.status.toUpperCase().replace('-', ' ');
    return (
      `${word}: ${r.recipeId} ${r.model} ${r.workload} ctx ${r.ctx ?? '?'} ${r.cache}${cap}  ` +
      `${build}  [${ids}]${r.reasons.length ? '  ' + r.reasons.join('; ') : ''}`
    );
  });
  const count = (status: RecheckStatus) => results.filter((r) => r.status === status).length;
  const names: [RecheckStatus, string][] = [
    ['planned', 'to run'],
    ['ok', 'without a regression'],
    ['regression', 'with a regression'],
    ['not-measured', 'not measured'],
    ['skipped', 'skipped'],
    ['current', 'current'],
  ];
  const total = names
    .filter(([status]) => count(status) > 0)
    .map(([status, name]) => `${count(status)} ${name}`);
  return [...lines, `Configurations: ${total.join(', ') || 'none with a valid row'}`, ''].join(
    '\n',
  );
}
