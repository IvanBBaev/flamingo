import type { TaskDef } from '../types.ts';
import { spec as readFile } from './tc-01-read-file/task.ts';
import { spec as searchCode } from './tc-02-search-code/task.ts';
import { spec as requestTimeout } from './tc-03-request-timeout/task.ts';
import { spec as twoIssues } from './tc-04-two-issues/task.ts';
import { spec as noToolNeeded } from './tc-05-no-tool-needed/task.ts';
import { spec as missingArgument } from './tc-06-missing-argument/task.ts';
import { spec as maintenanceWindow } from './tc-07-maintenance-window/task.ts';
import { spec as logLevel } from './tc-08-log-level/task.ts';
import { spec as alertRule } from './tc-09-alert-rule/task.ts';
import { spec as orderSearch } from './tc-10-order-search/task.ts';
import { spec as parallelCalls } from './tc-11-parallel-calls/task.ts';
import { spec as batchRename } from './tc-12-batch-rename/task.ts';
import { spec as writeFile } from './tc-13-write-file/task.ts';
import { spec as autoscaling } from './tc-14-autoscaling/task.ts';

export const defs: readonly TaskDef[] = [
  readFile,
  searchCode,
  requestTimeout,
  twoIssues,
  noToolNeeded,
  missingArgument,
  maintenanceWindow,
  logLevel,
  alertRule,
  orderSearch,
  parallelCalls,
  batchRename,
  writeFile,
  autoscaling,
];
