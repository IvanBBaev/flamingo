/** Exit codes every command uses (overview §8). */
export const EXIT = {
  ok: 0,
  /** Runtime failure. */
  failure: 1,
  /** Usage error, refusal with a reason, or not implemented. */
  usage: 2,
  mixed: 3,
  invalid: 4,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export type CliIo = {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
};

export type Command = {
  readonly name: string;
  /** One line for `memfit --help`. */
  readonly summary: string;
  /** True while the command is a P0-01 skeleton stub. */
  readonly stub?: true;
  run(args: readonly string[], io: CliIo): Promise<ExitCode>;
};

/** A command whose owning story has not landed yet: prints "not implemented", exits 2. */
export function notImplementedCommand(name: string, summary: string): Command {
  return {
    name,
    summary,
    stub: true,
    run(_args, io) {
      io.stderr(`memfit ${name}: not implemented\n`);
      return Promise.resolve(EXIT.usage);
    },
  };
}
