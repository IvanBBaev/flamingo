// Manifest and loader of the K2 task set (P0-12); the format is described in ./README.md.
import { join } from 'node:path';
import { defs as algorithms } from './algorithms/index.ts';
import { defs as asyncTasks } from './async/index.ts';
import { defs as collections } from './collections/index.ts';
import { defs as dataStructures } from './data-structures/index.ts';
import { defs as nodeIo } from './node-io/index.ts';
import { defs as numeric } from './numeric/index.ts';
import { defs as objects } from './objects/index.ts';
import { defs as parsing } from './parsing/index.ts';
import { defs as strings } from './strings/index.ts';
import { defs as toolCall } from './tool-call/index.ts';
import type { TaskCategory, TaskDef, TaskSpec, ToolCall, ToolDefinition } from './types.ts';

export type * from './types.ts';
export { runHiddenTest, writeCandidate } from './harness.ts';
export type { CandidateFile, Outcome, RunOptions, RunResult } from './harness.ts';

/** Absolute path of this directory. */
export const TASKS_DIR = import.meta.dirname;

const BY_CATEGORY: Readonly<Record<TaskCategory, readonly TaskDef[]>> = {
  strings,
  collections,
  algorithms,
  parsing,
  'data-structures': dataStructures,
  async: asyncTasks,
  'node-io': nodeIo,
  numeric,
  objects,
  'tool-call': toolCall,
};

function toSpec(def: TaskDef): TaskSpec {
  const relDir = `${def.category}/${def.id}`;
  const dir = join(TASKS_DIR, relDir);
  const ext = def.kind === 'tool-call' ? 'json' : 'ts';
  return {
    ...def,
    relDir,
    dir,
    taskFile: join(dir, 'task.ts'),
    reference: join(dir, `reference.${ext}`),
    broken: join(dir, `broken.${ext}`),
  };
}

/** Every task, in a stable order: by category as listed above, then as each index lists them. */
export const TASKS: readonly TaskSpec[] = Object.values(BY_CATEGORY).flatMap((defs) =>
  defs.map(toSpec),
);

/** The coding tasks (K2's paired set) and the tool-call slice. */
export const CODING_TASKS: readonly TaskSpec[] = TASKS.filter((task) => task.kind === 'module');
export const TOOL_CALL_TASKS: readonly TaskSpec[] = TASKS.filter(
  (task) => task.kind === 'tool-call',
);

export function getTask(id: string): TaskSpec {
  const task = TASKS.find((candidate) => candidate.id === id);
  if (task === undefined) throw new Error(`unknown K2 task: ${id}`);
  return task;
}

export type OpenAiTool = { readonly type: 'function'; readonly function: ToolDefinition };

export type ChatMessage = { readonly role: 'system' | 'user'; readonly content: string };

const MODULE_SYSTEM =
  'You are an expert TypeScript and Node.js engineer. Answer with exactly one TypeScript ' +
  'module in a single ```ts code block and nothing else.';

const MODULE_RULES = `Rules:
- One self-contained ES module for Node.js 22. Node built-ins (imported with the \`node:\` prefix)
  are allowed; npm packages are not.
- Erasable TypeScript only: no \`enum\`, no \`namespace\`, no constructor parameter properties.
- Export the names above with exactly these signatures; helpers may stay unexported.
- Do not read stdin, print, or call \`process.exit\`; the module is imported by a test.`;

const TOOL_SYSTEM =
  'You are an assistant that acts through the tools provided. When the request needs a tool, ' +
  'call it with arguments that follow its JSON schema exactly; make every call the request ' +
  'needs. When no tool can do what is asked, or required information is missing, answer in ' +
  'plain text without calling a tool.';

/** The chat messages to send for `task` at temperature 0. */
export function renderMessages(task: TaskSpec): readonly ChatMessage[] {
  if (task.kind === 'tool-call') {
    return [
      { role: 'system', content: TOOL_SYSTEM },
      { role: 'user', content: task.prompt },
    ];
  }
  const user = `${task.prompt}\n\nYour module must export:\n\n\`\`\`ts\n${task.signature}\n\`\`\`\n\n${MODULE_RULES}`;
  return [
    { role: 'system', content: MODULE_SYSTEM },
    { role: 'user', content: user },
  ];
}

/** The `tools` request field (OpenAI-compatible) for a tool-call task; empty otherwise. */
export function renderTools(task: TaskSpec): readonly OpenAiTool[] {
  if (task.kind !== 'tool-call') return [];
  return task.tools.map((tool) => ({ type: 'function', function: tool }));
}

/**
 * The candidate source in a model reply: the longest fenced code block, or the whole reply
 * when it has no fence.
 */
export function extractCode(reply: string): string {
  const blocks = [...reply.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)].map((match) => match[1] ?? '');
  if (blocks.length === 0) return reply.trim();
  return blocks.reduce((best, block) => (block.length > best.length ? block : best));
}

/** Converts OpenAI-compatible `tool_calls` (arguments as a JSON string) to `ToolCall`s. */
export function toToolCalls(
  raw: readonly { readonly function: { readonly name: string; readonly arguments: string } }[],
): ToolCall[] {
  return raw.map((call) => {
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments);
    } catch {
      args = { __unparsable__: call.function.arguments };
    }
    const record =
      typeof args === 'object' && args !== null && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : { __not_an_object__: args };
    return { name: call.function.name, arguments: record };
  });
}
