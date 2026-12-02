// Gate step 7: schema of every recipe (recipes/*.json) and of the catalogue.
import { fileURLToPath } from 'node:url';
import { checkAll as checkCatalogue } from '@memfit/models';
import { checkAll as checkRecipes } from '@memfit/recipes';
import { report } from './lib/report.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const recipes = report('recipes', await checkRecipes({ repoRoot }));
const catalogue = report('catalogue', await checkCatalogue({ repoRoot }));
process.exitCode = Math.max(recipes, catalogue);
