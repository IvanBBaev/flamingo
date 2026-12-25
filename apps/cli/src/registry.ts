import type { Command } from './command.ts';
import { benchCommand } from './commands/bench.ts';
import { connectCommand } from './commands/connect.ts';
import { doctorCommand } from './commands/doctor.ts';
import { holdCommand } from './commands/hold.ts';
import { importCommand } from './commands/import.ts';
import { modelsCommand } from './commands/models.ts';
import { planCommand } from './commands/plan.ts';
import { pullCommand } from './commands/pull.ts';
import { runCommand } from './commands/run.ts';
import { serveCommand } from './commands/serve.ts';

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
];

export function findCommand(name: string): Command | undefined {
  return commands.find((command) => command.name === name);
}
