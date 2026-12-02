// Types of the K2 task set (P0-12). The harness (P0-11) consumes `TaskSpec` from ./index.ts.

/** Coding categories plus the tool-call slice. */
export type TaskCategory =
  | 'strings'
  | 'collections'
  | 'algorithms'
  | 'parsing'
  | 'data-structures'
  | 'async'
  | 'node-io'
  | 'numeric'
  | 'objects'
  | 'tool-call';

export type Difficulty = 'easy' | 'medium' | 'hard';

/**
 * `module`: the model writes one TypeScript ES module; the hidden check imports it.
 * `tool-call`: the model answers with tool calls; the harness records them as JSON.
 */
export type TaskKind = 'module' | 'tool-call';

/** A tool offered to the model, in the OpenAI-compatible `function` shape. */
export type ToolDefinition = {
  readonly name: string;
  readonly description: string;
  /** JSON Schema of the arguments object. */
  readonly parameters: Readonly<Record<string, unknown>>;
};

/** One tool call as the harness records it from the model's reply. */
export type ToolCall = {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
};

/** The candidate module as the hidden check sees it: its namespace object. */
export type CandidateModule = Readonly<Record<string, unknown>>;

type DefBase = {
  /** Unique, stable, equal to the task's directory name. */
  readonly id: string;
  readonly title: string;
  readonly category: TaskCategory;
  readonly difficulty: Difficulty;
  /** Task-specific instruction; `renderMessages` adds the shared preamble. */
  readonly prompt: string;
  /** Wall-clock limit for one hidden-test run, Node start-up included. */
  readonly timeLimitMs: number;
};

export type ModuleTaskDef = DefBase & {
  readonly kind: 'module';
  /** Exported names the hidden check reads. */
  readonly entry: readonly string[];
  /** TypeScript declaration of the entry points, shown to the model verbatim. */
  readonly signature: string;
};

export type ToolCallTaskDef = DefBase & {
  readonly kind: 'tool-call';
  readonly tools: readonly ToolDefinition[];
};

export type TaskDef = ModuleTaskDef | ToolCallTaskDef;

/** A hidden check: resolves when the candidate is correct, throws otherwise. */
export type ModuleCheck = (mod: CandidateModule) => void | Promise<void>;
export type ToolCallCheck = (calls: readonly ToolCall[]) => void | Promise<void>;

/** A task definition plus the absolute paths of its files, as the manifest returns it. */
export type TaskSpec = TaskDef & {
  /** `<category>/<id>`, relative to the tasks directory. */
  readonly relDir: string;
  readonly dir: string;
  /** The hidden test: exports `spec` and `check`. Never shown to the model. */
  readonly taskFile: string;
  /** Known-good solution (`reference.ts` or `reference.json`). */
  readonly reference: string;
  /** Deliberate near-miss that the hidden test must reject (`broken.ts` or `broken.json`). */
  readonly broken: string;
};
