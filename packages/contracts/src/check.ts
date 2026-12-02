/** Result of a repository checker (`checkAll()` in results, recipes and models). */
export type CheckReport = {
  readonly ok: boolean;
  /** Number of files or entries examined. */
  readonly checked: number;
  /** One human-readable line per problem; empty when `ok`. */
  readonly errors: readonly string[];
};

export type CheckOptions = {
  /** Absolute path of the repository root the checker scans. */
  readonly repoRoot: string;
};

export type Checker = (options: CheckOptions) => Promise<CheckReport>;
