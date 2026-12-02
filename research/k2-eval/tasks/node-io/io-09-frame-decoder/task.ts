import type { Transform } from 'node:stream';
import { assert, eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-09-frame-decoder',
  title: 'Length-prefixed frame encoder and streaming decoder',
  category: 'node-io',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['encodeFrame', 'createFrameDecoder'],
  signature: `import type { Transform } from 'node:stream';
export function encodeFrame(payload: Uint8Array): Buffer;
export function createFrameDecoder(): Transform;`,
  prompt: `A frame is a 4-byte unsigned big-endian payload length followed by exactly that many
payload bytes. Lengths can exceed 65 535 and use all 32 bits (unsigned).

- \`encodeFrame(payload)\` returns a new \`Buffer\` holding the frame for \`payload\`.
- \`createFrameDecoder()\` returns a new \`node:stream\` \`Transform\`. Its writable side takes
  \`Buffer\` chunks (not object mode); its readable side is in object mode and emits each
  decoded payload as a \`Buffer\`, in order. An empty payload is emitted as an empty
  \`Buffer\`.
- The input is cut into chunks at arbitrary positions: a chunk may hold several frames, part
  of a frame, or part of a length header.
- When the input ends, every complete frame must already have been emitted. If bytes of an
  incomplete frame are left over (a partial header or a partial payload), the stream fails
  with an \`Error\` whose message contains \`truncated frame\` (pass it to the flush callback).
  Frames completed before that are still emitted.`,
};

type MakeDecoder = () => Transform;
type Encode = (payload: Uint8Array) => Buffer;
type Result = { frames: string[]; error: string | undefined; allBuffers: boolean };

async function decode(make: MakeDecoder, chunks: Uint8Array[]): Promise<Result> {
  const stream = make();
  const frames: string[] = [];
  let allBuffers = true;
  stream.on('data', (frame: unknown) => {
    if (!Buffer.isBuffer(frame)) allBuffers = false;
    frames.push(Buffer.from(frame as Uint8Array).toString('hex'));
  });
  const error = await new Promise<string | undefined>((resolve) => {
    stream.on('end', () => resolve(undefined));
    stream.on('error', (e: unknown) => resolve(e instanceof Error ? e.message : String(e)));
    for (const chunk of chunks) stream.write(chunk);
    stream.end();
  });
  return { frames, error, allBuffers };
}

function frameOf(payload: Uint8Array): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

function bytewise(data: Uint8Array): Uint8Array[] {
  return Array.from(data, (byte) => Uint8Array.of(byte));
}

export async function check(mod: CandidateModule): Promise<void> {
  const encodeFrame = fn<Encode>(mod, 'encodeFrame');
  const make = fn<MakeDecoder>(mod, 'createFrameDecoder');
  eq(encodeFrame(Uint8Array.of(0xab, 0xcd)).toString('hex'), '00000002abcd', 'encode');
  eq(encodeFrame(new Uint8Array(0)).toString('hex'), '00000000', 'encode empty');
  eq(encodeFrame(new Uint8Array(70000)).subarray(0, 4).toString('hex'), '00011170', 'big header');

  const payloads = [
    Uint8Array.of(1, 2, 3),
    new Uint8Array(0),
    Uint8Array.of(0xff),
    new Uint8Array(0),
  ];
  const stream = Buffer.concat(payloads.map(frameOf));
  const hex = payloads.map((p) => Buffer.from(p).toString('hex'));
  const whole = await decode(make, [stream]);
  eq(whole, { frames: hex, error: undefined, allBuffers: true }, 'one chunk');
  eq(
    await decode(make, bytewise(stream)),
    { frames: hex, error: undefined, allBuffers: true },
    'byte by byte',
  );
  eq(await decode(make, []), { frames: [], error: undefined, allBuffers: true }, 'no input');

  const next = rng(4096);
  const big = Uint8Array.from({ length: 70000 }, () => randInt(next, 0, 255));
  const mixed = [big, Uint8Array.of(7), new Uint8Array(0), big.subarray(0, 300)];
  const data = Buffer.concat(mixed.map(frameOf));
  for (let round = 0; round < 5; round += 1) {
    const chunks: Uint8Array[] = [];
    for (let at = 0; at < data.length;) {
      const size = randInt(next, 1, 9000);
      chunks.push(data.subarray(at, at + size));
      at += size;
    }
    const result = await decode(make, chunks);
    eq(result.error, undefined, `round ${round}: no error`);
    eq(result.frames.length, mixed.length, `round ${round}: frame count`);
    const expectedHex = mixed.map((p) => Buffer.from(p).toString('hex'));
    assert.ok(
      result.frames.every((f, i) => f === expectedHex[i]),
      `round ${round}: payloads`,
    );
  }

  const partialHeader = Buffer.concat([frameOf(Uint8Array.of(9)), Uint8Array.of(0, 0, 0)]);
  const r1 = await decode(make, bytewise(partialHeader));
  eq(r1.frames, ['09'], 'frames before a partial header');
  assert.match(r1.error ?? '', /truncated frame/, 'partial header fails the stream');

  const partialPayload = Buffer.concat([
    frameOf(Uint8Array.of(5)),
    Uint8Array.of(0, 0, 0, 3, 1, 2),
  ]);
  const r2 = await decode(make, [partialPayload]);
  eq(r2.frames, ['05'], 'frames before a partial payload');
  assert.match(r2.error ?? '', /truncated frame/, 'partial payload fails the stream');

  const huge = await decode(make, [Uint8Array.of(0x80, 0, 0, 0, 1, 2)]);
  eq(huge.frames, [], 'a length above 2^31 is unsigned');
  assert.match(huge.error ?? '', /truncated frame/, 'huge declared length is truncated');
}
