import type { TaskDef } from '../types.ts';
import { spec as wordWrap } from './str-01-word-wrap/task.ts';
import { spec as slugify } from './str-02-slugify/task.ts';
import { spec as snakeCase } from './str-03-snake-case/task.ts';
import { spec as truncateMiddle } from './str-04-truncate-middle/task.ts';
import { spec as textTable } from './str-08-text-table/task.ts';
import { spec as visibleWidth } from './str-09-visible-width/task.ts';
import { spec as graphemeReverse } from './str-10-grapheme-reverse/task.ts';
import { spec as dedent } from './str-13-dedent/task.ts';
import { spec as naturalCompare } from './str-14-natural-compare/task.ts';
import { spec as justify } from './str-15-justify/task.ts';
import { spec as inlineMarkup } from './str-16-inline-markup/task.ts';
import { spec as bracketCheck } from './str-17-bracket-check/task.ts';

export const defs: readonly TaskDef[] = [
  wordWrap,
  slugify,
  snakeCase,
  truncateMiddle,
  textTable,
  visibleWidth,
  graphemeReverse,
  dedent,
  naturalCompare,
  justify,
  inlineMarkup,
  bracketCheck,
];
