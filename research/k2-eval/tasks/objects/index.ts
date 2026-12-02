import type { TaskDef } from '../types.ts';
import { spec as getPath } from './obj-01-get-path/task.ts';
import { spec as setIn } from './obj-02-set-in/task.ts';
import { spec as flattenKeys } from './obj-03-flatten-keys/task.ts';
import { spec as pickPaths } from './obj-04-pick-paths/task.ts';
import { spec as deepMerge } from './obj-05-deep-merge/task.ts';
import { spec as deepEqual } from './obj-06-deep-equal/task.ts';
import { spec as diff } from './obj-07-diff/task.ts';
import { spec as stableStringify } from './obj-08-stable-stringify/task.ts';
import { spec as cloneGraph } from './obj-09-clone-graph/task.ts';
import { spec as unflatten } from './obj-10-unflatten/task.ts';

export const defs: readonly TaskDef[] = [
  getPath,
  setIn,
  flattenKeys,
  pickPaths,
  deepMerge,
  deepEqual,
  diff,
  stableStringify,
  cloneGraph,
  unflatten,
];
