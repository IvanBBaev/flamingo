// Gate step 6: schema, hash and labels of every committed row (results/rows/**).
import { fileURLToPath } from 'node:url';
import { checkAll } from '@memfit/results';
import { report } from './lib/report.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
process.exitCode = report('results', await checkAll({ repoRoot }));
