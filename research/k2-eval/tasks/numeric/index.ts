import type { TaskDef } from '../types.ts';
import { spec as formatBytes } from './num-01-format-bytes/task.ts';
import { spec as ordinal } from './num-02-ordinal/task.ts';
import { spec as baseAlphabet } from './num-03-base-alphabet/task.ts';
import { spec as roundHalfEven } from './num-04-round-half-even/task.ts';
import { spec as allocateCents } from './num-05-allocate-cents/task.ts';
import { spec as percentile } from './num-06-percentile/task.ts';
import { spec as businessDays } from './num-07-business-days/task.ts';
import { spec as isoWeek } from './num-08-iso-week/task.ts';
import { spec as rationalExpr } from './num-09-rational-expr/task.ts';
import { spec as repeatingDecimal } from './num-10-repeating-decimal/task.ts';

export const defs: readonly TaskDef[] = [
  formatBytes,
  ordinal,
  baseAlphabet,
  roundHalfEven,
  allocateCents,
  percentile,
  businessDays,
  isoWeek,
  rationalExpr,
  repeatingDecimal,
];
