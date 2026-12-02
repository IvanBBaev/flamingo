import type { TaskDef } from '../types.ts';
import { spec as col01 } from './col-01-chunk/task.ts';
import { spec as col02 } from './col-02-group-by/task.ts';
import { spec as col03 } from './col-03-unique-by/task.ts';
import { spec as col04 } from './col-04-window-counts/task.ts';
import { spec as col05 } from './col-05-diff-by-id/task.ts';
import { spec as col06 } from './col-06-merge-runs/task.ts';
import { spec as col07 } from './col-07-top-k-ties/task.ts';
import { spec as col08 } from './col-08-keyset-page/task.ts';
import { spec as col09 } from './col-09-forest-from-parents/task.ts';
import { spec as col10 } from './col-10-lazy-windows/task.ts';
import { spec as col11 } from './col-11-multi-key-sort/task.ts';

export const defs: readonly TaskDef[] = [
  col01,
  col02,
  col03,
  col04,
  col05,
  col06,
  col07,
  col08,
  col09,
  col10,
  col11,
];
