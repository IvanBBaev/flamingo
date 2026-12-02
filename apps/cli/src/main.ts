import { runCli } from './cli.ts';
import { EXIT } from './command.ts';

const io = {
  stdout: (text: string) => void process.stdout.write(text),
  stderr: (text: string) => void process.stderr.write(text),
};

try {
  process.exitCode = await runCli(process.argv.slice(2), io);
} catch (error: unknown) {
  io.stderr(`memfit: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = EXIT.failure;
}
