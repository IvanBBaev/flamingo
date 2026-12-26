// Recipes: load and validate engine recipes, expand placeholders, launch, probe (ADR 0008).
export {
  PLACEHOLDERS,
  RecipeError,
  expandRecipe,
  usedPlaceholders,
  type ExpandedLaunch,
  type Placeholder,
  type RecipeValues,
} from './expand.ts';
export { loadRecipe, validateRecipe } from './load.ts';
export { createEngineGuard, engineGuard, type EngineGuard, type GuardHost } from './guard.ts';
export {
  EngineExitError,
  launchRecipe,
  type LaunchOptions,
  type LaunchedEngine,
  type ProcessExit,
} from './launch.ts';
export { probeVersion, type ProbeOptions } from './probe.ts';
export { checkAll } from './check.ts';
export {
  COMPARATORS,
  checkVersion,
  isVersionRange,
  parseProbedVersion,
  parseVersionRange,
  versionRangeReason,
  type Bound,
  type Comparator,
  type Version,
} from './versions.ts';
