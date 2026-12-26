import { parseArgs } from 'node:util';
import { forgetReference, formatReferences, listReferences } from '@memfit/bench';
import { EXIT, type CliIo, type ExitCode } from '../command.ts';

export const PARITY_STORE_USAGE: readonly string[] = [
  '  --parity-refs      List the stored parity references',
  '  --parity-forget <id>  Remove one stored parity reference, by an id of --parity-refs',
];

export function isParityStore(args: readonly string[]): boolean {
  return args.some(
    (arg) =>
      arg === '--parity-refs' || arg === '--parity-forget' || arg.startsWith('--parity-forget='),
  );
}

/** `memfit bench --parity-refs` and `--parity-forget`: exits 1 when no reference has the id. */
export async function runParityStore(
  args: readonly string[],
  io: CliIo,
  dir: string,
): Promise<ExitCode> {
  let forget: string | undefined;
  let json: boolean | undefined;
  try {
    const { values } = parseArgs({
      args: [...args],
      allowPositionals: false,
      strict: true,
      options: {
        'parity-refs': { type: 'boolean' },
        'parity-forget': { type: 'string' },
        json: { type: 'boolean' },
      },
    });
    forget = values['parity-forget'];
    json = values.json;
    if (values['parity-refs'] && forget !== undefined)
      throw new Error('choose --parity-refs or --parity-forget');
    if (forget === '') throw new Error('--parity-forget requires an id');
  } catch (error) {
    io.stderr('memfit bench: ' + (error as Error).message + '\n');
    return EXIT.usage;
  }
  try {
    if (forget === undefined) {
      const stored = await listReferences(dir);
      // The compared outputs are long and only the parity phase reads them.
      const rows = stored.map(({ id, reference }) => {
        if (reference === null) return { id, readable: false };
        const { outputs: _outputs, ...rest } = reference;
        return { id, readable: true, ...rest };
      });
      io.stdout(json ? JSON.stringify(rows) + '\n' : formatReferences(stored));
      return EXIT.ok;
    }
    const { id } = await forgetReference(dir, forget);
    io.stdout(json ? JSON.stringify({ forgotten: id }) + '\n' : `Forgot parity reference ${id}\n`);
    return EXIT.ok;
  } catch (error) {
    io.stderr('memfit bench: ' + (error as Error).message + '\n');
    return EXIT.failure;
  }
}
