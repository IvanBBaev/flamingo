// Shared tool definitions and comparison helpers for the tool-call slice. Lives beside the
// task directories; it is not a task.
import { assert } from '../assert.ts';
import type { ToolCall, ToolDefinition } from '../types.ts';

/** Services every ops tool accepts; an enum keeps the right argument unique. */
const SERVICE = {
  type: 'string',
  enum: ['auth', 'billing', 'checkout', 'search'],
  description: 'Service name.',
} as const;

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: readonly string[],
): ToolDefinition {
  return {
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
  };
}

export const READ_FILE = tool(
  'read_file',
  'Return the contents of a file in the repository.',
  { path: { type: 'string', description: 'Path relative to the repository root.' } },
  ['path'],
);

export const LIST_DIR = tool(
  'list_dir',
  'List the entries of a directory in the repository.',
  { path: { type: 'string', description: 'Path relative to the repository root.' } },
  ['path'],
);

export const WRITE_FILE = tool(
  'write_file',
  'Create or overwrite a file in the repository with exactly the given content.',
  {
    path: { type: 'string', description: 'Path relative to the repository root.' },
    content: { type: 'string', description: 'The complete new file content.' },
  },
  ['path', 'content'],
);

export const SEARCH_CODE = tool(
  'search_code',
  'Search the repository for a literal string.',
  {
    query: { type: 'string', description: 'Literal text to find (not a regular expression).' },
    file_type: {
      type: 'string',
      enum: ['ts', 'js', 'json', 'md', 'any'],
      description: "Only search files of this type. Defaults to 'any'.",
    },
  },
  ['query'],
);

export const RUN_TESTS = tool(
  'run_tests',
  'Run the unit tests below a directory and report the results.',
  { path: { type: 'string', description: 'Directory relative to the repository root.' } },
  ['path'],
);

export const RENAME_SYMBOLS = tool(
  'rename_symbols',
  'Rename identifiers in one source file. All renames in one call are applied together.',
  {
    file: { type: 'string', description: 'Path relative to the repository root.' },
    renames: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'Current identifier.' },
          to: { type: 'string', description: 'New identifier.' },
        },
        required: ['from', 'to'],
        additionalProperties: false,
      },
    },
  },
  ['file', 'renames'],
);

export const SET_TIMEOUT = tool(
  'set_request_timeout',
  'Set the request timeout of a service.',
  {
    service: SERVICE,
    seconds: { type: 'integer', minimum: 1, description: 'Timeout in seconds.' },
  },
  ['service', 'seconds'],
);

export const SET_LOG_LEVEL = tool(
  'set_log_level',
  'Set the minimum severity a service logs; messages below it are dropped.',
  {
    service: SERVICE,
    level: {
      type: 'string',
      enum: ['trace', 'debug', 'info', 'warn', 'error'],
      description: 'Minimum level, from least to most severe: trace, debug, info, warn, error.',
    },
  },
  ['service', 'level'],
);

export const SCALE_SERVICE = tool(
  'scale_service',
  'Run a fixed number of instances of a service and turn autoscaling off.',
  { service: SERVICE, replicas: { type: 'integer', minimum: 0 } },
  ['service', 'replicas'],
);

export const SET_AUTOSCALING = tool(
  'set_autoscaling',
  'Let a service scale itself between a minimum and a maximum number of instances.',
  {
    service: SERVICE,
    min_replicas: { type: 'integer', minimum: 1 },
    max_replicas: { type: 'integer', minimum: 1 },
  },
  ['service', 'min_replicas', 'max_replicas'],
);

export const DEPLOY = tool(
  'deploy',
  'Deploy a version of a service to an environment.',
  {
    service: SERVICE,
    version: { type: 'string', description: 'Semantic version, e.g. 1.4.0.' },
    environment: { type: 'string', enum: ['staging', 'production'] },
  },
  ['service', 'version', 'environment'],
);

export const CREATE_ISSUE = tool(
  'create_issue',
  'File one issue in the tracker.',
  {
    title: { type: 'string' },
    labels: {
      type: 'array',
      items: { type: 'string', enum: ['ui', 'backend', 'payments', 'docs', 'performance'] },
    },
    priority: { type: 'string', enum: ['low', 'medium', 'high'] },
  },
  ['title', 'labels', 'priority'],
);

export const SCHEDULE_MAINTENANCE = tool(
  'schedule_maintenance',
  'Book a maintenance window.',
  {
    start: {
      type: 'string',
      description: 'Start time in UTC as YYYY-MM-DDTHH:MM:SSZ.',
    },
    duration_minutes: { type: 'integer', minimum: 1 },
  },
  ['start', 'duration_minutes'],
);

export const CREATE_ALERT_RULE = tool(
  'create_alert_rule',
  'Create an alert that fires when a metric, averaged over a window, meets a condition.',
  {
    name: { type: 'string' },
    metric: { type: 'string' },
    condition: {
      type: 'object',
      properties: {
        operator: { type: 'string', enum: ['>', '>=', '<', '<='] },
        threshold: { type: 'number' },
      },
      required: ['operator', 'threshold'],
      additionalProperties: false,
    },
    window_minutes: { type: 'integer', minimum: 1 },
    notify: { type: 'array', items: { type: 'string' }, description: 'Channels or addresses.' },
  },
  ['name', 'metric', 'condition', 'window_minutes', 'notify'],
);

export const SEARCH_ORDERS = tool(
  'search_orders',
  'Search shop orders. Every filter is optional; omit a filter to not restrict on it.',
  {
    status: { type: 'string', enum: ['open', 'paid', 'shipped', 'refunded', 'cancelled'] },
    created_from: {
      type: 'string',
      description: 'Earliest creation date, inclusive, as YYYY-MM-DD.',
    },
    created_before: {
      type: 'string',
      description: 'Creation date bound, exclusive: only orders created before this day.',
    },
    min_total_cents: {
      type: 'integer',
      description: 'Smallest order total to include, inclusive, in euro cents.',
    },
    sort: { type: 'string', enum: ['newest', 'oldest', 'total_desc', 'total_asc'] },
  },
  [],
);

/** Recursively sorts object keys so two values compare by content only. */
function canon(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canon);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canon((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/**
 * Asserts that `calls` are exactly `expected`, in any order. `normalize` maps each call
 * before the comparison, e.g. to sort an argument array whose order does not matter.
 */
export function expectCalls(
  calls: readonly ToolCall[],
  expected: readonly ToolCall[],
  normalize: (call: ToolCall) => ToolCall = (call) => call,
): void {
  const key = (call: ToolCall): string => JSON.stringify(canon(normalize(call)));
  assert.deepStrictEqual(calls.map(key).sort(), expected.map(key).sort(), 'tool calls (any order)');
}

/** Sorts the array argument `name` of a call (for arguments that are sets). */
export function sortArg(call: ToolCall, name: string): ToolCall {
  const value = call.arguments[name];
  if (!Array.isArray(value)) return call;
  const sorted = [...value].sort((a, b) =>
    JSON.stringify(canon(a)).localeCompare(JSON.stringify(canon(b))),
  );
  return { name: call.name, arguments: { ...call.arguments, [name]: sorted } };
}
