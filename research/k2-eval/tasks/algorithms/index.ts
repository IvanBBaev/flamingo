import type { TaskDef } from '../types.ts';
import { spec as alg01 } from './alg-01-lower-bound/task.ts';
import { spec as alg02 } from './alg-02-id-gaps/task.ts';
import { spec as alg03 } from './alg-03-least-loaded/task.ts';
import { spec as alg04 } from './alg-04-build-order/task.ts';
import { spec as alg05 } from './alg-05-cheapest-route/task.ts';
import { spec as alg06 } from './alg-06-free-slots/task.ts';
import { spec as alg07 } from './alg-07-suggest-spelling/task.ts';
import { spec as alg08 } from './alg-08-host-clusters/task.ts';
import { spec as alg09 } from './alg-09-best-schedule/task.ts';
import { spec as alg10 } from './alg-10-rate-limiter/task.ts';
import { spec as alg11 } from './alg-11-min-moves/task.ts';
import { spec as alg12 } from './alg-12-line-diff/task.ts';
import { spec as alg13 } from './alg-13-critical-path/task.ts';

export const defs: readonly TaskDef[] = [
  alg01,
  alg02,
  alg03,
  alg04,
  alg05,
  alg06,
  alg07,
  alg08,
  alg09,
  alg10,
  alg11,
  alg12,
  alg13,
];
