import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ggufSummarySchema, memoryBreakdownSchema } from '@memfit/contracts';
import { memoryBreakdown, readGgufSummary } from '@memfit/gguf-meta';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from '../command.ts';
import { INSPECT_CONTEXTS, INSPECT_USAGE, runInspect, type Inspection } from './inspect.ts';

type Tensor = readonly [name: string, dimensions: readonly number[], type: number, bytes: number];

const ALIGNMENT = 32;
const padded = (size: number): number => Math.ceil(size / ALIGNMENT) * ALIGNMENT;

/** A GGUF file with these metadata values and tensors; the tensor data is zeros. */
function gguf(metadata: Record<string, string | number>, tensors: readonly Tensor[]): Buffer {
  const u32 = (value: number) => Buffer.from(Uint32Array.of(value).buffer);
  const u64 = (value: number) => Buffer.from(BigUint64Array.of(BigInt(value)).buffer);
  const text = (value: string) =>
    Buffer.concat([u64(Buffer.byteLength(value)), Buffer.from(value)]);
  let offset = 0;
  const index = tensors.map(([name, dimensions, type, bytes]) => {
    const at = offset;
    offset += padded(bytes);
    return Buffer.concat([
      text(name),
      u32(dimensions.length),
      ...dimensions.map(u64),
      u32(type),
      u64(at),
    ]);
  });
  const head = Buffer.concat([
    Buffer.from('GGUF'),
    u32(3),
    u64(tensors.length),
    u64(Object.keys(metadata).length),
    ...Object.entries(metadata).flatMap(([key, value]) =>
      typeof value === 'number'
        ? [text(key), u32(4), u32(value)]
        : [text(key), u32(8), text(value)],
    ),
    ...index,
  ]);
  return Buffer.concat([head, Buffer.alloc(padded(head.length) - head.length + offset)]);
}

const shape = (architecture: string) => ({
  'general.architecture': architecture,
  'general.file_type': 15,
  [`${architecture}.context_length`]: 40_960,
  [`${architecture}.embedding_length`]: 64,
  [`${architecture}.block_count`]: 2,
  [`${architecture}.attention.head_count`]: 4,
});

const MOE = gguf(
  {
    ...shape('qwen3moe'),
    'general.name': 'Tiny MoE',
    'qwen3moe.expert_count': 8,
    'qwen3moe.expert_used_count': 2,
    'qwen3moe.vocab_size': 1234,
    'tokenizer.ggml.model': 'gpt2',
    'tokenizer.ggml.pre': 'qwen2',
    'tokenizer.chat_template': '{{ messages }}',
  },
  [
    ['token_embd.weight', [256, 4], 12, 576],
    ['blk.0.ffn_down_exps.weight', [256, 8], 12, 1152],
    ['blk.0.attn_norm.weight', [64], 0, 256],
    ['blk.1.odd.weight', [32], 99, 32],
  ],
);
const DENSE = gguf(shape('llama'), [['token_embd.weight', [64, 4], 1, 512]]);

describe('memfit inspect', { timeout: 60_000 }, () => {
  let home: string;
  let file: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-inspect-'));
    file = join(home, 'moe.gguf');
    await writeFile(file, MOE);
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  async function run(...args: string[]) {
    let stdout = '';
    let stderr = '';
    const io = {
      stdout: (text: string) => void (stdout += text),
      stderr: (text: string) => void (stderr += text),
    };
    const code = await runInspect(args, io, { home });
    return { code, stdout, stderr };
  }

  async function store(id: string, name: string, body: Buffer = MOE): Promise<string> {
    const dir = join(home, '.memfit', 'models', id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), body);
    return join(dir, name);
  }

  it('prints its usage', async () => {
    expect(await run('--help')).toEqual({ code: EXIT.ok, stdout: INSPECT_USAGE, stderr: '' });
  });

  it('AC1: prints the facts of a mixture-of-experts model', async () => {
    const { code, stdout, stderr } = await run(file);
    expect({ code, stderr }).toEqual({ code: EXIT.ok, stderr: '' });
    const lines = stdout.split('\n').map((line) => line.replaceAll(/ {2,}/g, ' | '));
    expect(lines).toEqual([
      `file | ${file}`,
      `size | 0.00 GiB (${MOE.length.toLocaleString('en-US')} bytes)`,
      'name | Tiny MoE',
      'architecture | qwen3moe',
      'type | mixture of experts: 8 experts, 2 used per token',
      'quantisation | Q4_K_M',
      'parameters | 3,168',
      'layers | 2',
      'context limit | 40,960 tokens',
      'tokenizer | gpt2, pre-tokenizer qwen2, 1,234 tokens, with a chat template',
      '',
      'TENSORS | COUNT | PARAMETERS | SIZE',
      'Q4_K | 2 | 3,072 | 0.00 GiB',
      'F32 | 1 | 64 | 0.00 GiB',
      'type 99 | 1 | 32 | 0.00 GiB',
      '',
      'CONTEXT | WEIGHTS | OF THEM EXPERTS | KV | COMPUTE | TOTAL',
      '4,096 | 0.00 GiB | 0.00 GiB | 0.00 GiB | 0.01 GiB | 0.01 GiB',
      '8,192 | 0.00 GiB | 0.00 GiB | 0.00 GiB | 0.01 GiB | 0.01 GiB',
      '16,384 | 0.00 GiB | 0.00 GiB | 0.01 GiB | 0.01 GiB | 0.02 GiB',
      '32,768 | 0.00 GiB | 0.00 GiB | 0.02 GiB | 0.01 GiB | 0.02 GiB',
      '65,536 * | 0.00 GiB | 0.00 GiB | 0.03 GiB | 0.01 GiB | 0.04 GiB',
      '* above the context limit of the model',
      'Estimate gguf-estimate/1, not a measurement: one sequence, KV cache in f16, and an',
      'allowance for the compute buffers.',
      '',
    ]);
  });

  it('AC1: --json validates against the gguf contract and has the estimate of a record', async () => {
    const { code, stdout } = await run(file, '--json');
    expect(code).toBe(EXIT.ok);
    const { summary, memory, ...rest } = JSON.parse(stdout) as Inspection;
    expect(ggufSummarySchema.parse(summary)).toEqual(await readGgufSummary(file));
    expect(summary.experts).toEqual({ count: 8, usedPerToken: 2, bytes: 1152 });
    expect(memory.map((row) => memoryBreakdownSchema.parse(row))).toEqual(
      INSPECT_CONTEXTS.map((ctx) => memoryBreakdown(summary, ctx)),
    );
    expect(rest).toEqual({
      id: null,
      path: file,
      tensors: [
        { type: 'Q4_K', count: 2, parameters: 3072, bytes: 1728 },
        { type: 'F32', count: 1, parameters: 64, bytes: 256 },
        { type: 'type 99', count: 1, parameters: 32, bytes: 32 },
      ],
      tokenizer: { model: 'gpt2', pre: 'qwen2', vocabularySize: 1234, chatTemplate: true },
    });
  });

  it('names the tensor types as the GGUF specification does', async () => {
    // `enum ggml_type` of the specification, by code; `-` is a code it has removed.
    const names =
      'F32 F16 Q4_0 Q4_1 - - Q5_0 Q5_1 Q8_0 Q8_1 Q2_K Q3_K Q4_K Q5_K Q6_K Q8_K IQ2_XXS IQ2_XS ' +
      'IQ3_XXS IQ1_S IQ4_NL IQ3_S IQ2_S IQ4_XS I8 I16 I32 I64 F64 IQ1_M BF16 - - - TQ1_0 TQ2_0 ' +
      '- - - MXFP4 NVFP4 Q1_0 Q2_0 F8_E4M3';
    const expected = names.split(' ').map((name, type) => (name === '-' ? `type ${type}` : name));
    // One tensor of every code, told apart by its number of elements.
    const tensors = expected.map((_, type): Tensor => [`t${type}.weight`, [type + 1], type, 512]);
    await writeFile(file, gguf(shape('llama'), tensors));
    const { code, stdout } = await run(file, '--json');
    expect(code).toBe(EXIT.ok);
    const groups = [...(JSON.parse(stdout) as Inspection).tensors];
    expect(groups.sort((a, b) => a.parameters - b.parameters).map(({ type }) => type)).toEqual(
      expected,
    );
  });

  it('describes a dense model that names little, at the contexts asked for', async () => {
    await writeFile(file, DENSE);
    const { code, stdout } = await run(file, '--ctx', '8192', '--ctx', '100', '--ctx', '8192');
    expect(code).toBe(EXIT.ok);
    expect(stdout).toMatch(/^name +not named in the file$/m);
    expect(stdout).toMatch(/^type +dense$/m);
    expect(stdout).toMatch(/^tokenizer +not named in the file, no chat template$/m);
    expect(stdout).toMatch(/^CONTEXT +WEIGHTS +KV +COMPUTE +TOTAL\n100 .*\n8,192 .*\nEstimate/m);
  });

  it('AC2: resolves a model id through the store', async () => {
    const path = await store('tiny-moe', 'tiny.gguf');
    const { code, stdout } = await run('tiny-moe', '--json');
    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(stdout)).toMatchObject({ id: 'tiny-moe', path, summary: { layers: 2 } });
    const dir = join(home, '.memfit', 'models');
    expect((await run('tiny-moe', '--json', '--dir', dir)).stdout).toBe(stdout);
    expect((await run('tiny-moe')).stdout).toMatch(/^id +tiny-moe\nfile /);
  });

  it('refuses an id without exactly one readable file', async () => {
    expect(await run('nope')).toMatchObject({
      code: EXIT.usage,
      stderr: expect.stringContaining("no model 'nope'") as string,
    });
    const paths = [await store('two', 'a.gguf'), await store('two', 'b.gguf')];
    const two = await run('two');
    expect(two.code).toBe(EXIT.usage);
    for (const path of paths) expect(two.stderr).toContain(path);

    const gone = join(home, 'gone.gguf');
    const dir = join(home, '.memfit', 'models', 'hf-gone');
    await mkdir(dir);
    await symlink(gone, join(dir, 'gone.gguf'));
    expect(await run('hf-gone')).toEqual({
      code: EXIT.usage,
      stdout: '',
      stderr: `memfit inspect: the file of 'hf-gone' is missing: ${gone}\n`,
    });
  });

  it('AC3: a file that is not GGUF exits 1 with the message of the reader', async () => {
    await writeFile(file, 'plain text, not a model');
    expect(await run(file)).toEqual({
      code: EXIT.failure,
      stdout: '',
      stderr: 'memfit inspect: not a GGUF file: it does not start with "GGUF"\n',
    });
    await writeFile(file, MOE.subarray(0, 100));
    expect(await run(file, '--json')).toMatchObject({ code: EXIT.failure, stdout: '' });
    // A directory exists, so it is not a missing file.
    expect((await run(`${home}/`)).code).toBe(EXIT.failure);
  });

  it('AC3: a missing file exits 2', async () => {
    const missing = join(home, 'missing.gguf');
    expect(await run(missing)).toEqual({
      code: EXIT.usage,
      stdout: '',
      stderr: `memfit inspect: cannot read ${missing} (ENOENT)\n`,
    });
  });

  it('says that a part of a split model is only a part', async () => {
    await writeFile(file, gguf({ ...shape('llama'), 'split.count': 3 }, []));
    const { code, stdout, stderr } = await run(file, '--json');
    expect(code).toBe(EXIT.ok);
    expect(stderr).toContain('one of 3 parts');
    expect(() => JSON.parse(stdout) as unknown).not.toThrow();
  });

  it('prints no control character of the file', async () => {
    const name = 'a\u001b[2Jb\u009bc\nd';
    await writeFile(file, gguf({ ...shape('llama'), 'general.name': name }, []));
    expect((await run(file)).stdout).toMatch(/^name +a\?\[2Jb\?c\?d$/m);
    const { stdout } = await run(file, '--json');
    expect(stdout).not.toMatch(/[\u001b\u009b]/);
    expect((JSON.parse(stdout) as Inspection).summary.name).toBe(name);
  });

  it.each([
    [[]],
    [['a.gguf', 'b.gguf']],
    [['a.gguf', '--ctx', '0']],
    [['a.gguf', '--ctx', '8k']],
    [['a.gguf', '--dir', '/tmp']],
    [['tiny', '--dir', '']],
    [['a.gguf', '--what']],
  ])('refuses the arguments %j', async (args) => {
    const { code, stdout, stderr } = await run(...args);
    expect({ code, stdout }).toEqual({ code: EXIT.usage, stdout: '' });
    expect(stderr).toMatch(/^memfit inspect: /);
  });
});
