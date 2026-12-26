import { parseArgs } from 'node:util';
import {
  defaultHoldCollaborators,
  holdBallast,
  interruptSignal,
  type HeldCap,
  type HoldCollaborators,
  type HoldReport,
} from '@memfit/bench';
import { EXIT, type Command, type ExitCode } from '../command.ts';
import { BenchUsageError, parseEnforcedGb, refusalExit } from './bench.ts';

export const HOLD_USAGE = [
  'Usage: memfit hold --enforced <GB> [--wait] [-- <command> [argument...]]',
  '',
  'Leaves only <GB> of memory for another program.',
  'With a command: starts it once the cap is held, and releases the cap when it ends.',
  'The command runs without a shell and keeps the terminal; memfit reports on stderr.',
  'Without a command: holds until Ctrl-C. Start your program after the cap is held, and',
  'stop it before you end the hold.',
  '`memfit bench --enforced` places its own ballast and does not need this command.',
  '',
  'Options:',
  '  --enforced <GB>    Memory cap in GB (1 GB = 1024 MiB)',
  '  --wait             Wait for a running bench instead of exiting 2',
  '  -h, --help         Show this help',
  '',
  'Exits: 0 held until interrupted, 1 the cap could not be held or was lost,',
  '       2 usage or refusal.',
  'With a command: its own exit status, 128 + n if signal n ended it, 127 if it was not',
  '       found, 126 if it could not be started; 1 and 2 as above.',
  '',
].join('\n');

export type HoldFlags = {
  readonly enforcedGb: number;
  readonly wait: boolean;
  /** The program and arguments after `--`. */
  readonly command?: readonly string[];
};

/** Parses the `memfit hold` flags; throws `BenchUsageError` on any problem. */
export function parseHoldArgs(args: readonly string[]): HoldFlags {
  const { own, command } = splitCommand(args);
  let values: { enforced?: string; wait?: boolean };
  try {
    ({ values } = parseArgs({
      args: [...own],
      strict: true,
      allowPositionals: false,
      options: { enforced: { type: 'string' }, wait: { type: 'boolean' } },
    }));
  } catch (error) {
    throw new BenchUsageError((error as Error).message);
  }
  if (values.enforced === undefined) throw new BenchUsageError('--enforced is required');
  const enforcedGb = parseEnforcedGb(values.enforced);
  if (command !== undefined && !command[0]) {
    throw new BenchUsageError('there is no command after --');
  }
  return { enforcedGb, wait: values.wait === true, ...(command === undefined ? {} : { command }) };
}

/** Everything after the first `--` belongs to the command, also what looks like our own flag. */
function splitCommand(args: readonly string[]): {
  own: readonly string[];
  command?: readonly string[];
} {
  const at = args.indexOf('--');
  return at === -1 ? { own: args } : { own: args.slice(0, at), command: args.slice(at + 1) };
}

const gib = (bytes: number): string => (bytes / 2 ** 30).toFixed(2);

function heldText({ host, capBytes, ballastBytes }: HeldCap, program?: string): string {
  return (
    `Cap held: ${gib(capBytes)} GB free for your program ` +
    `(ballast ${gib(ballastBytes)} GB of ${gib(host.memBytes)} GB, wired).\n` +
    (program === undefined
      ? 'Start the program now. Press Ctrl-C here after it has stopped.\n'
      : `Starting ${program}.\n`)
  );
}

function duration(ms: number): string {
  const total = Math.round(ms / 1000);
  const [h, min, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return [...(h > 0 ? [`${h} h`] : []), ...(h + min > 0 ? [`${min} min`] : []), `${s} s`].join(' ');
}

const BALLAST_TEXT: Readonly<Record<HoldReport['ballast'], string>> = {
  wired: 'stayed wired',
  unconfirmed: 'wired at every readable check, but the last check could not read it',
  lost: 'lost',
};

/** The lines printed once the ballast is gone. */
export function reportText(report: HoldReport): string {
  const { swapStartBytes: start, swapEndBytes: end } = report;
  const swap = (bytes: number | null): string => (bytes === null ? 'unknown' : `${gib(bytes)} GB`);
  const lines = [
    `Held for: ${duration(report.heldMs)}`,
    `Swap used: ${swap(start)} at the start, ${swap(end)} at the end`,
    `Worst memory pressure: ${report.worstPressure ?? 'unknown'}`,
    `Ballast: ${BALLAST_TEXT[report.ballast]}`,
  ];
  if (start !== null && end !== null && end > start) {
    const mib = ((end - start) / 2 ** 20).toFixed(2);
    lines.push(
      `Warning: swap grew by ${mib} MiB under the cap, so the program may not have fitted in it`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** `memfit hold` with replaceable collaborators and interrupt source. */
export function createHoldCommand(
  collaborators: () => HoldCollaborators = defaultHoldCollaborators,
  interrupts: typeof interruptSignal = interruptSignal,
): Command {
  return {
    name: 'hold',
    summary: 'Hold a memory cap for another program',
    async run(args, io) {
      const { own } = splitCommand(args);
      if (own.includes('--help') || own.includes('-h')) {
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
      const { command, ...cap } = flags;
      // The command owns stdout, so that its output can be piped.
      const print = command === undefined ? io.stdout : io.stderr;
      const interrupt = interrupts();
      try {
        const result = await holdBallast(
          {
            ...cap,
            signal: interrupt.signal,
            ...(command === undefined
              ? {}
              : { command: { argv: command, onInterrupt: interrupt.onInterrupt } }),
            onHeld: (held) => print(heldText(held, command?.[0])),
            onReleased: (report) => print(reportText(report)),
            warn: (message) => io.stderr(`memfit hold: ${message}\n`),
          },
          collaborators(),
        );
        if (result.outcome === 'interrupted') {
          io.stderr('memfit hold: interrupted before the cap was held\n');
          return EXIT.failure;
        }
        print('Cap released.\n');
        // The command's own status, which may lie outside memfit's exit codes.
        return (result.status ?? EXIT.ok) as ExitCode;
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
