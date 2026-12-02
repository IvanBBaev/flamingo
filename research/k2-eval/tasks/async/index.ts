import type { TaskDef } from '../types.ts';
import { spec as mapLimit } from './asy-01-map-limit/task.ts';
import { spec as retryBackoff } from './asy-02-retry-backoff/task.ts';
import { spec as settleAll } from './asy-03-settle-all/task.ts';
import { spec as mutex } from './asy-04-mutex/task.ts';
import { spec as semaphore } from './asy-05-semaphore/task.ts';
import { spec as debounce } from './asy-06-debounce/task.ts';
import { spec as throttle } from './asy-07-throttle/task.ts';
import { spec as withTimeout } from './asy-08-with-timeout/task.ts';
import { spec as runSteps } from './asy-09-run-steps/task.ts';
import { spec as singleFlight } from './asy-10-single-flight/task.ts';
import { spec as mapOrdered } from './asy-11-map-ordered/task.ts';

export const defs: readonly TaskDef[] = [
  mapLimit,
  retryBackoff,
  settleAll,
  mutex,
  semaphore,
  debounce,
  throttle,
  withTimeout,
  runSteps,
  singleFlight,
  mapOrdered,
];
