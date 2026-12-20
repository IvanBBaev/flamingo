// Interrupt the second cell with two live FakeEngine processes, one acting as ballast.
import { runMatrix } from '../matrix.ts';
import { matrixFakes, testMatrix } from './matrix.ts';

const out = process.argv[2]!;
const c = matrixFakes(out);
let count = 0;
let ballastPid = 0;
try {
  await runMatrix(
    testMatrix(out),
    {
      ...c,
      cache: async (context) => {
        const prepared = await c.cache(context);
        if (++count !== 2 || prepared.status !== 'done') return prepared;
        const session = await c.openEngine(context.flags.recipe);
        const ballast = await session.launch({ model: context.modelPath, ctx: 2048 });
        ballastPid = ballast.pid;
        return { status: 'done', report: { ...prepared.report, release: ballast.stop } };
      },
      sampler: (pid, options) => {
        if (count === 2) {
          process.stdout.write(JSON.stringify([pid, ballastPid]) + '\n');
          process.kill(process.pid, 'SIGINT');
        }
        return c.sampler(pid, options);
      },
    },
    { keepAwake: () => () => {} },
  );
  throw new Error('expected interrupt');
} catch (error) {
  if (!(error instanceof Error) || error.message !== 'matrix interrupted') throw error;
}
