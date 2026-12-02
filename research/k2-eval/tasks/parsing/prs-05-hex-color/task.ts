import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-05-hex-color',
  title: 'Hex colour notation to RGBA',
  category: 'parsing',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['parseHexColor'],
  signature:
    'export function parseHexColor(hex: string): { r: number; g: number; b: number; a: number };',
  prompt: `Implement \`parseHexColor(hex)\`, which parses a hex colour into
\`{ r, g, b, a }\`.

- Valid input is \`#\` followed by exactly 3, 4, 6 or 8 hexadecimal digits, upper or lower
  case. Nothing else is allowed (no surrounding spaces, no missing \`#\`).
- 6 digits: \`#RRGGBB\`; 8 digits: \`#RRGGBBAA\`. 3 and 4 digits are the short forms
  \`#RGB\` and \`#RGBA\`, where each digit is written twice (\`#f80\` means \`#ff8800\`).
- \`r\`, \`g\` and \`b\` are integers 0–255. \`a\` is the alpha byte divided by 255 (plain
  division, no rounding), or exactly 1 when there is no alpha.
- Invalid input throws an \`Error\`.
- Return the object with exactly the keys r, g, b, a.`,
};

type Parse = (hex: string) => { r: number; g: number; b: number; a: number };

export async function check(mod: CandidateModule): Promise<void> {
  const parse = fn<Parse>(mod, 'parseHexColor');
  eq(parse('#ff8800'), { r: 255, g: 136, b: 0, a: 1 }, 'six digits');
  eq(parse('#F80'), { r: 255, g: 136, b: 0, a: 1 }, 'three digits, upper case');
  eq(parse('#1a2b3c80'), { r: 26, g: 43, b: 60, a: 128 / 255 }, 'eight digits');
  eq(parse('#0f08'), { r: 0, g: 255, b: 0, a: 136 / 255 }, 'four digits');
  eq(parse('#000'), { r: 0, g: 0, b: 0, a: 1 }, 'black');
  eq(parse('#abcdef00'), { r: 171, g: 205, b: 239, a: 0 }, 'transparent');
  for (const bad of ['ff8800', '#ff88001', '#ggg', '', '#', ' #fff', '#12345']) {
    await throwsErr(() => parse(bad), `rejects ${JSON.stringify(bad)}`);
  }
}
