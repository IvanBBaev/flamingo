import type { Transform } from 'node:stream';
import { assert, eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-04-line-splitter',
  title: 'Transform stream that splits UTF-8 bytes into lines',
  category: 'node-io',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['createLineSplitter'],
  signature: `import type { Transform } from 'node:stream';
export function createLineSplitter(): Transform;`,
  prompt: `Implement \`createLineSplitter()\`, which returns a new \`node:stream\` \`Transform\`. Its
writable side takes \`Buffer\` chunks of UTF-8 text (not object mode); its readable side is
in object mode and emits one JavaScript string per line.

- Chunks are cut at arbitrary byte positions: a multi-byte character, or a \`\\r\\n\` pair,
  may be split across two chunks. Decode correctly across chunk boundaries.
- A line ends at each \`\\n\`. The emitted string excludes the \`\\n\`, and also excludes a
  \`\\r\` directly before that \`\\n\`. A \`\\r\` anywhere else is ordinary text.
- Empty lines are emitted as \`''\` (so \`'a\\n\\nb\\n'\` gives \`'a'\`, \`''\`, \`'b'\`).
- When the input ends, any text after the last \`\\n\` is emitted as a final line, unchanged,
  if it is not empty. Empty input emits nothing.`,
};

type MakeSplitter = () => Transform;

async function split(make: MakeSplitter, chunks: Buffer[]): Promise<unknown[]> {
  const stream = make();
  const out: unknown[] = [];
  const done = new Promise<void>((resolve, reject) => {
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  stream.on('data', (line: unknown) => out.push(line));
  for (const chunk of chunks) stream.write(chunk);
  stream.end();
  await done;
  return out;
}

function expected(text: string): string[] {
  const parts = text.split('\n');
  const last = parts.pop() ?? '';
  const lines = parts.map((p) => (p.endsWith('\r') ? p.slice(0, -1) : p));
  if (last !== '') lines.push(last);
  return lines;
}

function cut(bytes: Buffer, next: () => number): Buffer[] {
  const chunks: Buffer[] = [];
  let at = 0;
  while (at < bytes.length) {
    const size = randInt(next, 1, 7);
    chunks.push(bytes.subarray(at, at + size));
    at += size;
  }
  return chunks;
}

export async function check(mod: CandidateModule): Promise<void> {
  const make = fn<MakeSplitter>(mod, 'createLineSplitter');
  const b = (s: string): Buffer => Buffer.from(s, 'utf8');
  eq(await split(make, [b('a\n\nb\n')]), ['a', '', 'b'], 'empty line');
  eq(await split(make, []), [], 'empty input');
  eq(await split(make, [b('\n')]), [''], 'single newline');
  eq(await split(make, [b('x\r\ny\rz\r')]), ['x', 'y\rz\r'], 'lone carriage returns stay');
  eq(await split(make, [b('ab'), b('c\r'), b('\nd')]), ['abc', 'd'], 'CRLF split across chunks');
  const euro = b('€uro\n');
  eq(
    await split(make, [euro.subarray(0, 1), euro.subarray(1, 2), euro.subarray(2)]),
    ['€uro'],
    'split character',
  );
  const emoji = b('a😀b');
  eq(
    await split(make, [emoji.subarray(0, 3), emoji.subarray(3)]),
    ['a😀b'],
    'split surrogate pair',
  );

  const next = rng(1234);
  const pieces = ['a', 'é', '€', '😀', '\n', '\r\n', '\r', ' ', 'line'];
  for (let round = 0; round < 60; round += 1) {
    let text = '';
    const count = randInt(next, 0, 60);
    for (let i = 0; i < count; i += 1) text += pieces[randInt(next, 0, pieces.length - 1)] ?? '';
    const lines = await split(make, cut(b(text), next));
    assert.ok(
      lines.every((l) => typeof l === 'string'),
      `round ${round}: emits strings`,
    );
    eq(lines, expected(text), `round ${round}: ${JSON.stringify(text)}`);
  }
}
