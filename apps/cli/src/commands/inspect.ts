import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { GgufSummary, MemoryBreakdown } from '@memfit/contracts';
import {
  GgufError,
  memoryBreakdown,
  readGgufHead,
  summarize,
  type GgufHead,
} from '@memfit/gguf-meta';
import { StoreError, modelInfo } from '@memfit/models';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';
import { gib, printable, table } from './models.ts';

/** Contexts of the memory table when `--ctx` names none: 4K to 64K. */
export const INSPECT_CONTEXTS: readonly number[] = [4096, 8192, 16_384, 32_768, 65_536];

export const INSPECT_USAGE = [
  'Usage: memfit inspect <file.gguf | model id> [--ctx <tokens>]... [--json] [--dir <path>]',
  '',
  'Shows what a GGUF file holds and estimates the memory it needs. Reads only the head of the',
  'file, never the weights; starts no engine and makes no network call.',
  '',
  'An argument with a slash or the ending .gguf is a file; any other is the id of a model in',
  'the store.',
  '',
  'Options:',
  '  --ctx <tokens>  Context to estimate the memory for; may be repeated',
  `                  (default ${INSPECT_CONTEXTS.join(', ')})`,
  '  --json          Print JSON: {"id", "path", "summary", "tensors", "tokenizer", "memory"}',
  '  --dir <path>    Models directory for a model id (default ~/.memfit/models)',
  '  -h, --help      Show this help',
  '',
  'Exits: 0 done, 1 the file is not a usable GGUF or could not be read, 2 usage, no such file',
  'or no such model.',
  '',
].join('\n');

/** What `runInspect` takes from the machine. */
export type InspectDeps = {
  readonly home: string;
};

/** The tensors of one `ggml_type`. */
export type TensorGroup = {
  /** Name of the type; `type <n>` for one this command does not know. */
  readonly type: string;
  readonly count: number;
  readonly parameters: number;
  readonly bytes: number;
};

/** What the metadata says about the tokenizer; `null` for what the file does not name. */
export type TokenizerFacts = {
  /** `tokenizer.ggml.model`. */
  readonly model: string | null;
  /** `tokenizer.ggml.pre`. */
  readonly pre: string | null;
  /** `<architecture>.vocab_size`. */
  readonly vocabularySize: number | null;
  /** Whether the file has a `tokenizer.chat_template`. */
  readonly chatTemplate: boolean;
};

/** The `--json` output of `memfit inspect`. */
export type Inspection = {
  /** `null` when a file was named and not a model id. */
  readonly id: string | null;
  readonly path: string;
  /** Frozen `gguf` contract. */
  readonly summary: GgufSummary;
  /** Largest first. */
  readonly tensors: readonly TensorGroup[];
  readonly tokenizer: TokenizerFacts;
  /** One estimate per context, smallest first; the same rule as in a bench record. */
  readonly memory: readonly MemoryBreakdown[];
};

/** A wrong or missing argument, or a file that does not exist; exit 2. */
class InspectUsageError extends Error {
  override readonly name = 'InspectUsageError';
}

/** `ggml_type` values as the public GGUF specification names them. */
const TENSOR_TYPES: Readonly<Record<number, string>> = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  6: 'Q5_0',
  7: 'Q5_1',
  8: 'Q8_0',
  9: 'Q8_1',
  10: 'Q2_K',
  11: 'Q3_K',
  12: 'Q4_K',
  13: 'Q5_K',
  14: 'Q6_K',
  15: 'Q8_K',
  16: 'IQ2_XXS',
  17: 'IQ2_XS',
  18: 'IQ3_XXS',
  19: 'IQ1_S',
  20: 'IQ4_NL',
  21: 'IQ3_S',
  22: 'IQ2_S',
  23: 'IQ4_XS',
  24: 'I8',
  25: 'I16',
  26: 'I32',
  27: 'I64',
  28: 'F64',
  29: 'IQ1_M',
  30: 'BF16',
  34: 'TQ1_0',
  35: 'TQ2_0',
  39: 'MXFP4',
  40: 'NVFP4',
  41: 'Q1_0',
  42: 'Q2_0',
  43: 'F8_E4M3',
};

function parseInspectArgs(args: readonly string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: {
        ctx: { type: 'string', multiple: true },
        json: { type: 'boolean' },
        dir: { type: 'string' },
      },
    });
  } catch (error) {
    throw new InspectUsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  const [model] = positionals;
  if (model === undefined || model === '' || positionals.length > 1) {
    throw new InspectUsageError('name exactly one GGUF file or model id');
  }
  if (values.dir === '') throw new InspectUsageError('--dir must not be empty');
  const isFile = model.includes('/') || /\.gguf$/i.test(model);
  if (isFile && values.dir !== undefined) {
    throw new InspectUsageError('--dir is only for a model id');
  }
  const wrong = values.ctx?.find((text) => !/^[1-9]\d{0,14}$/.test(text));
  if (wrong !== undefined) {
    throw new InspectUsageError(`--ctx must be a whole number of 1 or more, not '${wrong}'`);
  }
  const contexts = [...new Set(values.ctx?.map(Number) ?? INSPECT_CONTEXTS)].sort((a, b) => a - b);
  return { model, isFile, contexts, dir: values.dir, json: values.json === true };
}

/** The path of the only file of a model in the store. */
async function storedFile(dir: string, id: string): Promise<string> {
  // The catalogue would add a digest and a licence, which are not shown here.
  const files = await modelInfo(dir, id, { catalogue: [] });
  const [file] = files;
  if (file === undefined || files.length > 1) {
    const paths = files.map(({ path }) => `\n  ${printable(path)}`).join('');
    throw new InspectUsageError(`'${id}' has ${files.length} files; name one of them:${paths}`);
  }
  if (file.broken) {
    const target = printable(file.target ?? file.path);
    throw new InspectUsageError(`the file of '${id}' is missing: ${target}`);
  }
  return file.path;
}

function tensorGroups(head: GgufHead): TensorGroup[] {
  const groups = new Map<number, TensorGroup>();
  for (const { type, elements, bytes } of head.tensors) {
    const group = groups.get(type);
    groups.set(type, {
      type: TENSOR_TYPES[type] ?? `type ${type}`,
      count: (group?.count ?? 0) + 1,
      parameters: (group?.parameters ?? 0) + elements,
      bytes: (group?.bytes ?? 0) + bytes,
    });
  }
  return [...groups.values()].sort((a, b) => b.bytes - a.bytes);
}

function tokenizerFacts({ metadata, skipped }: GgufHead, architecture: string): TokenizerFacts {
  const text = (key: string): string | null => {
    const value = metadata.get(key);
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const size = metadata.get(`${architecture}.vocab_size`);
  // The reader skips a long string, and a chat template can be one.
  const template = 'tokenizer.chat_template';
  return {
    model: text('tokenizer.ggml.model'),
    pre: text('tokenizer.ggml.pre'),
    vocabularySize: typeof size === 'number' && Number.isInteger(size) && size > 0 ? size : null,
    chatTemplate: text(template) !== null || skipped.has(template),
  };
}

const number = (value: number): string => value.toLocaleString('en-US');

function inspectionText({ id, path, summary, tensors, tokenizer, memory }: Inspection): string {
  const { experts } = summary;
  const vocabulary = tokenizer.vocabularySize;
  const facts = [
    ...(id === null ? [] : [['id', id]]),
    ['file', path],
    ['size', `${gib(summary.fileBytes)} (${number(summary.fileBytes)} bytes)`],
    ['name', summary.name ?? 'not named in the file'],
    ['architecture', summary.architecture],
    [
      'type',
      experts === null
        ? 'dense'
        : `mixture of experts: ${experts.count} experts, ${experts.usedPerToken} used per token`,
    ],
    ['quantisation', summary.quantisation ?? 'not named in the file'],
    ['parameters', number(summary.parameterCount)],
    ['layers', number(summary.layers)],
    ['context limit', `${number(summary.trainedContext)} tokens`],
    [
      'tokenizer',
      [
        tokenizer.model ?? 'not named in the file',
        ...(tokenizer.pre === null ? [] : [`pre-tokenizer ${tokenizer.pre}`]),
        ...(vocabulary === null ? [] : [`${number(vocabulary)} tokens`]),
        tokenizer.chatTemplate ? 'with a chat template' : 'no chat template',
      ].join(', '),
    ],
  ];
  const over = memory.some(({ ctx }) => ctx > summary.trainedContext);
  return [
    table(facts),
    '\n',
    table([
      ['TENSORS', 'COUNT', 'PARAMETERS', 'SIZE'],
      ...tensors.map((group) => [
        group.type,
        number(group.count),
        number(group.parameters),
        gib(group.bytes),
      ]),
    ]),
    '\n',
    table([
      [
        'CONTEXT',
        'WEIGHTS',
        ...(experts === null ? [] : ['OF THEM EXPERTS']),
        'KV',
        'COMPUTE',
        'TOTAL',
      ],
      ...memory.map((row) => [
        `${number(row.ctx)}${row.ctx > summary.trainedContext ? ' *' : ''}`,
        gib(row.weightsBytes),
        ...(experts === null ? [] : [gib(row.expertBytes)]),
        gib(row.kvBytes),
        gib(row.computeBytes),
        gib(row.totalBytes),
      ]),
    ]),
    ...(over ? ['* above the context limit of the model\n'] : []),
    `Estimate ${memory[0]?.rule}, not a measurement: one sequence, KV cache in f16, and an\n`,
    'allowance for the compute buffers.\n',
  ].join('');
}

/** JSON that is safe on a terminal: escapes the control characters JSON allows in a string. */
function toJson(value: Inspection): string {
  const text = JSON.stringify(value, null, 2).replaceAll(
    /[\x7f-\x9f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `${text}\n`;
}

function isMissing(error: GgufError): boolean {
  const code = (error.cause as NodeJS.ErrnoException | undefined)?.code ?? '';
  return error.code === 'io' && ['ENOENT', 'ENOTDIR'].includes(code);
}

/** `memfit inspect` with everything it takes from the machine passed in. */
export async function runInspect(
  args: readonly string[],
  io: CliIo,
  deps: InspectDeps,
): Promise<ExitCode> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(INSPECT_USAGE);
    return EXIT.ok;
  }
  try {
    const { model, isFile, contexts, dir, json } = parseInspectArgs(args);
    const path = isFile
      ? model
      : await storedFile(dir ?? join(deps.home, '.memfit', 'models'), model);
    const { head, fileBytes } = await readGgufHead(path);
    const summary = summarize(head, fileBytes);
    const inspection: Inspection = {
      id: isFile ? null : model,
      path,
      summary,
      tensors: tensorGroups(head),
      tokenizer: tokenizerFacts(head, summary.architecture),
      memory: contexts.map((ctx) => memoryBreakdown(summary, ctx)),
    };
    const parts = head.metadata.get('split.count');
    if (typeof parts === 'number' && parts > 1) {
      io.stderr(
        `memfit inspect: this file is one of ${parts} parts of a model; ` +
          'the tensors, sizes and estimates count this file only\n',
      );
    }
    io.stdout(json ? toJson(inspection) : inspectionText(inspection));
    return EXIT.ok;
  } catch (error) {
    if (error instanceof InspectUsageError) {
      io.stderr(`memfit inspect: ${error.message}\n`);
      return EXIT.usage;
    }
    if (error instanceof StoreError) {
      const hint = error.code === 'not-found' ? '; a file needs a path, such as ./model' : '';
      io.stderr(`memfit inspect: ${printable(error.message)}${hint}\n`);
      return error.code === 'io' ? EXIT.failure : EXIT.usage;
    }
    if (error instanceof GgufError) {
      // The message can hold a key or a tensor name of the file.
      io.stderr(`memfit inspect: ${printable(error.message)}\n`);
      return isMissing(error) ? EXIT.usage : EXIT.failure;
    }
    throw error;
  }
}

export const inspectCommand: Command = {
  name: 'inspect',
  summary: 'Show what a GGUF file holds and what it needs',
  run: (args, io) => runInspect(args, io, { home: homedir() }),
};
