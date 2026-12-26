import type { Command } from './command.ts';
import { benchCommand } from './commands/bench.ts';
import { cleanCommand } from './commands/clean.ts';
import { connectCommand } from './commands/connect.ts';
import { doctorCommand } from './commands/doctor.ts';
import { holdCommand } from './commands/hold.ts';
import { importCommand } from './commands/import.ts';
import { inspectCommand } from './commands/inspect.ts';
import { modelsCommand } from './commands/models.ts';
import { netCommand } from './commands/net.ts';
import { planCommand } from './commands/plan.ts';
import { pullCommand } from './commands/pull.ts';
import { runCommand } from './commands/run.ts';
import { serveCommand } from './commands/serve.ts';
import { statusCommand } from './commands/status.ts';

/** Every `memfit` command, in help order. Each lives in `commands/<name>.ts`. */
export const commands: readonly Command[] = [
  doctorCommand,
  benchCommand,
  holdCommand,
  planCommand,
  pullCommand,
  modelsCommand,
  importCommand,
  runCommand,
  serveCommand,
  connectCommand,
  inspectCommand,
  statusCommand,
  cleanCommand,
  netCommand,
];

export function findCommand(name: string): Command | undefined {
  return commands.find((command) => command.name === name);
}
