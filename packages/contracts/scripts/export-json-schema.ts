// Exports the frozen contracts as JSON Schema into packages/contracts/schema/ (generated,
// not committed). Contracts still at v0 get no file; W0-01b adds them when it freezes them.
import { fileURLToPath } from 'node:url';
import { exportJsonSchemas } from './json-schema.ts';

const files = await exportJsonSchemas(fileURLToPath(new URL('../schema/', import.meta.url)));
console.log(`contracts: JSON Schema of ${files.length} frozen contracts: ${files.join(', ')}`);
