import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-16-inline-markup',
  title: 'Inline emphasis markup to HTML',
  category: 'strings',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['renderInline'],
  signature: 'export function renderInline(source: string): string;',
  prompt: `Implement \`renderInline(source)\`, which converts a small inline markup language to HTML.
This is not Markdown; follow exactly these rules.

Scan \`source\` from left to right:

1. A backslash followed by \`\\\`, \`*\`, \`~\` or a backtick produces that second character as
   plain text (both characters are consumed). A backslash followed by anything else, or at the
   end, is a plain-text backslash (only the backslash is consumed).
2. A backtick starts a code span when another backtick appears later: everything up to the next
   backtick becomes \`<code>...</code>\` with its content HTML-escaped and nothing else
   interpreted (no backslash escapes, no markers). A backtick with no later backtick is plain
   text.
3. \`**\` is a strong marker; otherwise a single \`*\` is an emphasis marker; \`~~\` is a
   strike-through marker; a single \`~\` is plain text. (\`***\` is \`**\` followed by \`*\`.)
4. For a marker: if the innermost open element is of the same kind, close it. Otherwise, if an
   element of that kind is open further out, the marker is plain text. Otherwise open a new
   element of that kind. Elements render as \`<strong>\`, \`<em>\` and \`<del>\`; an element may
   be empty (\`****\` is \`<strong></strong>\`).
5. Any other character is plain text.

When the input ends, every element that is still open is undone, innermost first: its opening
marker is emitted as plain text in its place, followed by its already rendered content.

Plain text is HTML-escaped: \`&\` → \`&amp;\`, \`<\` → \`&lt;\`, \`>\` → \`&gt;\`, \`"\` → \`&quot;\`.
Nothing else is escaped.`,
};

type Render = (source: string) => string;

export function check(mod: CandidateModule): void {
  const renderInline = fn<Render>(mod, 'renderInline');
  const cases: [string, string][] = [
    ['plain & <b> "q"', 'plain &amp; &lt;b&gt; &quot;q&quot;'],
    ['*a* **b** ~~c~~', '<em>a</em> <strong>b</strong> <del>c</del>'],
    ['**bold *both* bold**', '<strong>bold <em>both</em> bold</strong>'],
    ['~~*x*~~', '<del><em>x</em></del>'],
    ['a *b', 'a *b'],
    ['*a **b* c**', '*a <strong>b* c</strong>'],
    ['**a *b**', '**a *b**'],
    ['x **y', 'x **y'],
    ['\\*not\\*', '*not*'],
    ['a\\b', 'a\\b'],
    ['a\\\\*b*', 'a\\<em>b</em>'],
    ['trailing \\', 'trailing \\'],
    ['`*x* <y>`', '<code>*x* &lt;y&gt;</code>'],
    ['`\\*`', '<code>\\*</code>'],
    ['\\`*a*\\`', '`<em>a</em>`'],
    ['tick ` alone', 'tick ` alone'],
    ['*a `b*` c*', '<em>a <code>b*</code> c</em>'],
    ['****', '<strong></strong>'],
    ['~a~', '~a~'],
    ['~~~x~~~', '<del>~x</del>~'],
    ['***x***', '**<em>x**</em>'],
    ['', ''],
  ];
  for (const [source, expected] of cases) {
    eq(renderInline(source), expected, JSON.stringify(source));
  }
}
