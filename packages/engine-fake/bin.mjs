#!/usr/bin/env node
// FakeEngine as a real child process (engine-contract §7):
//   node packages/engine-fake/bin.mjs --port <n> [--decode-rate r] [--prefill-rate r]
//     [--seed n] [--diverge-at n] [--rss-mib n] [--load-ms n] [--ctx n] [--model path]
//   and the opt-in modes of src/options.ts (reasoning, cache, timings, stall, death, ...).
// Node >= 22.18 strips the TypeScript types of the sources it imports.
import { main } from './src/main.ts';

await main(process.argv.slice(2));
