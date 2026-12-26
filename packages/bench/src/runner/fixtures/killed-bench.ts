// Launches an engine the way a bench does, prints its PID once it is noted, and waits to be killed.
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { guardSession } from '../guarded.ts';
import { matrixFakes, testMatrix } from './matrix.ts';

const out = process.argv[2]!;
const { recipe, model, ctx } = testMatrix(out).cells[0]!;
const c = matrixFakes(out);
const engine = await guardSession(await c.openEngine(recipe), c).launch({ model, ctx });
const note = join(out, 'run', `engine-${engine.pid}.json`);
for (;;) {
  const noted = await access(note).then(
    () => true,
    () => false,
  );
  if (noted) break;
  await delay(20);
}
process.stdout.write(`${engine.pid}\n`);
setInterval(() => undefined, 1000);
