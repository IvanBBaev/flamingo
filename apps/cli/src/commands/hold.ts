import { parseArgs } from 'node:util';
import {
  defaultHoldCollaborators,
  holdBallast,
  interruptSignal,
  type HeldCap,
  type HoldCollaborators,
} from '@memfit/bench';
import { EXIT, type Command } from '../command.ts';
import { BenchUsageError, parseEnforcedGb, refusalExit } from './bench.ts';

export const HOLD_USAGE = [
  'Usage: memfit hold --enforced <GB> [--wait]',
  '',
  'Leaves only <GB> of memory for a program you start yourself, until Ctrl-C.',
  'Start that program after the cap is held, and stop it before you end the hold.',
  '`memfit bench --enforced` places its own ballast and does not need this command.',
  '',
  'Options:',
  '  --enforced <GB>    Memory cap in GB (1 GB = 1024 MiB)',
  '  --wait             Wait for a running bench instead of exiting 2',
  '  -h, --help         Show this help',
  '',
  'Exits: 0 held until interrupted, 1 the cap could not be held or was lost,',
  '       2 usage or refusal.',
  '',
].join('\n');

export type HoldFlags = { readonly enforcedGb: number; readonly wait: boolean };

/** Parses the `memfit hold` flags; throws `BenchUsageError` on any problem. */
export function parseHoldArgs(args: readonly string[]): HoldFlags {
  let values: { enforced?: string; wait?: boolean };
  try {
    ({ values } = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: false,
      options: { enforced: { type: 'string' }, wait: { type: 'boolean' } },
    }));
  } catch (error) {
    throw new BenchUsageError((error as Error).message);
  }
  if (values.enforced === undefined) throw new BenchUsageError('--enforced is required');
  return { enforcedGb: parseEnforcedGb(values.enforced), wait: values.wait === true };
}

const gib = (bytes: number): string => (bytes / 2 ** 30).toFixed(2);

function heldText({ host, capBytes, ballastBytes }: HeldCap): string {
  return (
    `Cap held: ${gib(capBytes)} GB free for your program ` +
    `(ballast ${gib(ballastBytes)} GB of ${gib(host.memBytes)} GB, wired).\n` +
    'Start the program now. Press Ctrl-C here after it has stopped.\n'
  );
}

/** `memfit hold` with replaceable collaborators and interrupt source. */
export function createHoldCommand(
  collaborators: () => HoldCollaborators = defaultHoldCollaborators,
  interrupts: typeof interruptSignal = interruptSignal,
): Command {
  return {
    name: 'hold',
    summary: 'Hold a memory cap for a program you start yourself',
    async run(args, io) {
      if (args.includes('--help') || args.includes('-h')) {
        io.stdout(HOLD_USAGE);
        return EXIT.ok;
      }
      let flags: HoldFlags;
      try {
        flags = parseHoldArgs(args);
      } catch (error) {
        if (!(error instanceof BenchUsageError)) throw error;
        io.stderr(`memfit hold: ${error.message}\n\n${HOLD_USAGE}`);
        return EXIT.usage;
      }
      const interrupt = interrupts();
      try {
        const outcome = await holdBallast(
          {
            ...flags,
            signal: interrupt.signal,
            onHeld: (held) => io.stdout(heldText(held)),
            warn: (message) => io.stderr(`memfit hold: ${message}\n`),
          },
          collaborators(),
        );
        if (outcome === 'interrupted') {
          io.stderr('memfit hold: interrupted before the cap was held\n');
          return EXIT.failure;
        }
        io.stdout('Cap released.\n');
        return EXIT.ok;
      } catch (error) {
        io.stderr(`memfit hold: ${(error as Error).message}\n`);
        return refusalExit(error);
      } finally {
        interrupt.dispose();
      }
    },
  };
}

export const holdCommand = createHoldCommand();
