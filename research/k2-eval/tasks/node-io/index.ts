import type { TaskDef } from '../types.ts';
import { spec as base64url } from './io-01-base64url/task.ts';
import { spec as hashFile } from './io-02-hash-file/task.ts';
import { spec as resolveInside } from './io-03-resolve-inside/task.ts';
import { spec as lineSplitter } from './io-04-line-splitter/task.ts';
import { spec as varint } from './io-05-varint/task.ts';
import { spec as collectEvents } from './io-06-collect-events/task.ts';
import { spec as listFiles } from './io-07-list-files/task.ts';
import { spec as findDuplicates } from './io-08-find-duplicates/task.ts';
import { spec as frameDecoder } from './io-09-frame-decoder/task.ts';
import { spec as rotatingLog } from './io-10-rotating-log/task.ts';
import { spec as mirrorDir } from './io-11-mirror-dir/task.ts';

export const defs: readonly TaskDef[] = [
  base64url,
  hashFile,
  resolveInside,
  lineSplitter,
  varint,
  collectEvents,
  listFiles,
  findDuplicates,
  frameDecoder,
  rotatingLog,
  mirrorDir,
];
