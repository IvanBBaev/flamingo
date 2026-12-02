import type { TaskDef } from '../types.ts';
import { spec as ringBuffer } from './ds-01-ring-buffer/task.ts';
import { spec as deque } from './ds-02-deque/task.ts';
import { spec as bitset } from './ds-03-bitset/task.ts';
import { spec as lruCache } from './ds-04-lru-cache/task.ts';
import { spec as priorityQueue } from './ds-05-priority-queue/task.ts';
import { spec as disjointSets } from './ds-06-disjoint-sets/task.ts';
import { spec as ttlCache } from './ds-07-ttl-cache/task.ts';
import { spec as trie } from './ds-08-trie/task.ts';
import { spec as intervalSet } from './ds-09-interval-set/task.ts';
import { spec as sortedMultiset } from './ds-10-sorted-multiset/task.ts';
import { spec as textBuffer } from './ds-11-text-buffer-undo/task.ts';

export const defs: readonly TaskDef[] = [
  ringBuffer,
  deque,
  bitset,
  lruCache,
  priorityQueue,
  disjointSets,
  ttlCache,
  trie,
  intervalSet,
  sortedMultiset,
  textBuffer,
];
