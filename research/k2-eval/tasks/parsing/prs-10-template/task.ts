import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-10-template',
  title: 'Template renderer with paths and filters',
  category: 'parsing',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['render'],
  signature: 'export function render(template: string, data: Record<string, unknown>): string;',
  prompt: `Implement \`render(template, data)\`, which fills placeholders in a text template.

- A placeholder is \`{{\`, then a path, then zero or more \`| filter\` parts, then \`}}\`. Spaces
  are allowed around the path, the \`|\` signs and the filter names. Text outside
  placeholders is copied unchanged.
- A path is one or more segments joined by \`.\`. A segment is an identifier
  (\`[A-Za-z_][A-Za-z0-9_]*\`) or a non-negative integer written with digits only (an array
  index or numeric key). The path is looked up step by step starting from \`data\`.
- If any step is missing (the current value is \`null\` or \`undefined\`, is not an object, or
  does not have the key as an own property), throw an \`Error\` whose message contains the
  full path text exactly as written (for example \`user.name\`).
- The looked-up value becomes text: \`null\` gives \`''\`, a string stays as is, a number or
  boolean uses \`String(value)\`, anything else uses \`JSON.stringify(value)\`. A value of
  \`undefined\` that is an own property is treated as missing.
- Filters work on that text and are applied left to right: \`upper\` (toUpperCase),
  \`lower\` (toLowerCase), \`trim\`, \`first\` (the first character, or \`''\` for empty text)
  and \`length\` (the number of UTF-16 code units, as text). An unknown filter name or an
  empty filter throws an \`Error\`.
- \`\\{{\` (a backslash right before \`{{\`) writes a literal \`{{\` and starts no
  placeholder. A backslash anywhere else is ordinary text.
- A \`{{\` with no \`}}\` after it, or a placeholder whose path is invalid, throws an
  \`Error\`.`,
};

type Render = (template: string, data: Record<string, unknown>) => string;

export async function check(mod: CandidateModule): Promise<void> {
  const render = fn<Render>(mod, 'render');
  const data = {
    user: { name: 'Ada', tags: ['x', 'yz'], age: 36, admin: false, nick: null },
    s: '  ab',
    items: [{ id: 7 }, { id: 9 }],
    nothing: undefined,
  };
  eq(render('Hi {{user.name}}!', data), 'Hi Ada!', 'simple path');
  eq(render('{{ user.name | upper }}', data), 'ADA', 'spaces and filter');
  eq(render('{{items.1.id}}', data), '9', 'array index');
  eq(render('{{user.tags}}', data), '["x","yz"]', 'array as JSON');
  eq(render('{{items.0}}', data), '{"id":7}', 'object as JSON');
  eq(render('{{user.age}}/{{user.admin}}', data), '36/false', 'number and boolean');
  eq(render('[{{user.nick}}]', data), '[]', 'null is empty');
  eq(render('{{ s | trim | first }}', data), 'a', 'filters left to right');
  eq(render('{{ s | first | trim }}', data), '', 'filters left to right, reversed');
  eq(render('{{user.tags|length}}', data), '10', 'length of JSON text');
  eq(render('{{ user.name|lower|length }}', data), '3', 'chained');
  eq(render('a \\{{user.name}} b', data), 'a {{user.name}} b', 'escaped braces');
  eq(render('C:\\dir {{user.name}}', data), 'C:\\dir Ada', 'plain backslash');
  eq(render('no placeholders } {', data), 'no placeholders } {', 'plain text');
  await throwsErr(() => render('{{user.email}}', data), 'missing key', /user\.email/);
  await throwsErr(() => render('{{ items.5.id }}', data), 'missing index', /items\.5\.id/);
  await throwsErr(
    () => render('{{user.name.first}}', data),
    'step into string',
    /user\.name\.first/,
  );
  await throwsErr(() => render('{{nothing}}', data), 'undefined value', /nothing/);
  await throwsErr(() => render('{{user.nick.x}}', data), 'step into null', /user\.nick\.x/);
  await throwsErr(() => render('{{toString}}', data), 'inherited key', /toString/);
  await throwsErr(() => render('{{ user.name | shout }}', data), 'unknown filter');
  await throwsErr(() => render('{{ user.name | }}', data), 'empty filter');
  await throwsErr(() => render('Hi {{user.name', data), 'unclosed');
  await throwsErr(() => render('{{ user..name }}', data), 'empty segment');
  await throwsErr(() => render('{{}}', data), 'empty path');
}
