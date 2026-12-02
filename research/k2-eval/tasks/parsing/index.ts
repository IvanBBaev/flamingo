import type { TaskDef } from '../types.ts';
import { spec as duration } from './prs-01-duration/task.ts';
import { spec as queryString } from './prs-02-query-string/task.ts';
import { spec as iniConfig } from './prs-03-ini-config/task.ts';
import { spec as csv } from './prs-04-csv/task.ts';
import { spec as hexColor } from './prs-05-hex-color/task.ts';
import { spec as versionOrder } from './prs-06-version-order/task.ts';
import { spec as versionRange } from './prs-07-version-range/task.ts';
import { spec as arithmetic } from './prs-08-arithmetic/task.ts';
import { spec as logfmt } from './prs-09-logfmt/task.ts';
import { spec as template } from './prs-10-template/task.ts';
import { spec as glob } from './prs-11-glob/task.ts';
import { spec as shellWords } from './prs-12-shell-words/task.ts';

export const defs: readonly TaskDef[] = [
  duration,
  queryString,
  iniConfig,
  csv,
  hexColor,
  versionOrder,
  versionRange,
  arithmetic,
  logfmt,
  template,
  glob,
  shellWords,
];
