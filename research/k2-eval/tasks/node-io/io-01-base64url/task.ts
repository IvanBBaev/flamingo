import { assert, eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-01-base64url',
  title: 'Unpadded base64url encode and strict decode',
  category: 'node-io',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['toBase64Url', 'fromBase64Url'],
  signature: `export function toBase64Url(bytes: Uint8Array): string;
export function fromBase64Url(text: string): Uint8Array;`,
  prompt: `Implement two functions for the URL-safe base64 alphabet of RFC 4648 section 5 (\`A-Z\`,
\`a-z\`, \`0-9\`, \`-\` for 62 and \`_\` for 63). You may use Node built-ins.

- \`toBase64Url(bytes)\` encodes the bytes without any \`=\` padding. Empty input gives \`''\`.
- \`fromBase64Url(text)\` decodes unpadded base64url text into a \`Uint8Array\` (a \`Buffer\`
  is fine). It throws a \`TypeError\` if the text contains any character outside the
  alphabet (this includes \`=\`, \`+\`, \`/\` and whitespace) or if \`text.length % 4 === 1\`
  (no byte sequence encodes to such a length). Unused low bits of the last character are
  ignored, so \`'QR'\` decodes like \`'QQ'\`.`,
};

type Encode = (bytes: Uint8Array) => string;
type Decode = (text: string) => Uint8Array;

export function check(mod: CandidateModule): void {
  const toBase64Url = fn<Encode>(mod, 'toBase64Url');
  const fromBase64Url = fn<Decode>(mod, 'fromBase64Url');
  eq(toBase64Url(new Uint8Array([])), '', 'empty');
  eq(toBase64Url(new Uint8Array([0xfb, 0xff])), '-_8', 'url-safe characters, no padding');
  eq(toBase64Url(new Uint8Array([0x41])), 'QQ', 'one byte');
  eq(toBase64Url(new Uint8Array([1, 2, 3])), 'AQID', 'three bytes');
  const decoded = fromBase64Url('-_8');
  assert.ok(decoded instanceof Uint8Array, 'decode returns a Uint8Array');
  eq([...decoded], [0xfb, 0xff], 'decode');
  eq([...fromBase64Url('')], [], 'decode empty');
  eq([...fromBase64Url('QR')], [0x41], 'unused bits ignored');

  for (const bad of ['QQ==', 'ab+c', 'ab/c', 'ab c', 'abcde', 'Q', 'ab.c']) {
    try {
      fromBase64Url(bad);
      assert.fail(`fromBase64Url(${JSON.stringify(bad)}) must throw`);
    } catch (error) {
      assert.ok(
        error instanceof TypeError,
        `fromBase64Url(${JSON.stringify(bad)}) throws a TypeError`,
      );
    }
  }

  const next = rng(64);
  for (let round = 0; round < 300; round += 1) {
    const bytes = Uint8Array.from({ length: randInt(next, 0, 40) }, () => randInt(next, 0, 255));
    const expected = Buffer.from(bytes).toString('base64url');
    const text = toBase64Url(bytes);
    eq(text, expected, `encode round ${round}`);
    eq([...fromBase64Url(text)], [...bytes], `round trip ${round}`);
  }
}
