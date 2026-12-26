// Model servers that already hold memory, found with `ps`. Only the fixed list below can come
// out of this file: a listed name and a size, never a path, an argument, a pid or a user.
import type { HostReport } from '@memfit/contracts';
import type { RunCommand } from '../hardware/run.ts';

const PS = '/bin/ps';

/** A listed program counts when its resident size is above this. */
export const OTHER_ENGINE_MIN_BYTES = 2 ** 30;

export type OtherEngine = NonNullable<HostReport['otherEngines']>[number];

type Program = {
  readonly name: string;
  /** Executable names, in lower case. */
  readonly files?: readonly string[];
  /** Part of the executable's path, for apps that run the model in a helper process. */
  readonly dirs?: readonly string[];
  /** Python module or script; `mlx_lm` also covers `mlx_lm.server`. */
  readonly module?: string;
};

/** The fixed list. `name` is what a report shows. */
export const OTHER_ENGINE_PROGRAMS: readonly Program[] = [
  { name: 'LM Studio', files: ['llmster'], dirs: ['/LM Studio.app/', '/.lmstudio/'] },
  { name: 'ollama', files: ['ollama'], dirs: ['/Ollama.app/'] },
  { name: 'llama-server', files: ['llama-server'] },
  { name: 'llamafile', files: ['llamafile'] },
  { name: 'koboldcpp', files: ['koboldcpp', 'koboldcpp-mac-arm64'], module: 'koboldcpp' },
  { name: 'local-ai', files: ['local-ai'] },
  { name: 'mlx_lm', module: 'mlx_lm' },
  { name: 'mlx_vlm', module: 'mlx_vlm' },
  { name: 'llama_cpp', module: 'llama_cpp' },
  { name: 'vllm', module: 'vllm' },
];

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The listed name of an executable path, or `null`. */
function programOf(path: string): string | null {
  const file = baseName(path).toLowerCase();
  const found = OTHER_ENGINE_PROGRAMS.find(
    ({ files, dirs }) => files?.includes(file) || dirs?.some((dir) => path.includes(dir)),
  );
  return found?.name ?? null;
}

/**
 * The listed name of what a Python process runs, or `null`. Only the script or the `-m` module
 * counts: a later argument that mentions a listed name does not.
 */
function pythonProgramOf(executable: string, commandLine: string): string | null {
  const rest = commandLine.startsWith(`${executable} `)
    ? commandLine.slice(executable.length)
    : commandLine.replace(/^\S+/, '');
  const words = rest.split(/\s+/).filter(Boolean);
  let program: string | undefined;
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    if (word === '-c') return null;
    if (word === '-m') {
      program = words[i + 1];
      break;
    }
    if (word === '-X' || word === '-W') i++;
    else if (!word.startsWith('-')) {
      program = word;
      break;
    }
  }
  const module = baseName(program ?? '').split('.')[0];
  return (
    OTHER_ENGINE_PROGRAMS.find((p) => p.module !== undefined && p.module === module)?.name ?? null
  );
}

type Row = { readonly pid: string; readonly bytes: number; readonly path: string };

/** `ps -o pid=,rss=,comm=`: `rss` is in KiB, and `comm` is the executable's full path. */
function parseProcesses(text: string): Row[] {
  return text.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (match === null) return [];
    const [, pid = '', rss, path = ''] = match;
    return [{ pid, bytes: Number(rss) * 1024, path }];
  });
}

/**
 * Listed model servers above `OTHER_ENGINE_MIN_BYTES`, largest first; `null` when the process
 * list is unreadable. Command lines are read only for large Python processes, because `mlx_lm`
 * and the like show up as `Python`; they are matched here and dropped.
 */
export async function readOtherEngines(run: RunCommand): Promise<OtherEngine[] | null> {
  const list = await run(PS, ['-axww', '-o', 'pid=,rss=,comm=']);
  if (list.status !== 'ok') return null;
  const rows = parseProcesses(list.stdout);
  if (rows.length === 0) return null;
  const large = rows.filter((row) => row.bytes > OTHER_ENGINE_MIN_BYTES);

  const isPython = (row: Row) =>
    programOf(row.path) === null && /^python[\d.]*$/i.test(baseName(row.path));
  const pythons = large.filter(isPython);
  const commandLines = new Map<string, string>();
  if (pythons.length > 0) {
    // Pid 1 always exists: without it `ps` fails when every other process has just ended.
    const pids = ['1', ...pythons.map((row) => row.pid)].join(',');
    const result = await run(PS, ['-ww', '-o', 'pid=,args=', '-p', pids]);
    if (result.status !== 'ok') return null;
    for (const line of result.stdout.split('\n')) {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (match) commandLines.set(match[1] ?? '', match[2] ?? '');
    }
  }

  return large
    .flatMap((row) => {
      const name =
        programOf(row.path) ??
        (isPython(row) ? pythonProgramOf(row.path, commandLines.get(row.pid) ?? '') : null);
      return name === null ? [] : [{ name, residentBytes: row.bytes }];
    })
    .sort((a, b) => b.residentBytes - a.residentBytes || a.name.localeCompare(b.name));
}
