/**
 * Size limits of the reader. A file that announces more is rejected before anything of that
 * size is read or allocated. The defaults are far above what a real model needs.
 */
export type GgufLimits = {
  /** Bytes of header, metadata and tensor index the reader loads. */
  readonly maxHeadBytes: number;
  readonly maxMetadataCount: number;
  readonly maxTensorCount: number;
  /** The format allows keys of at most 65535 bytes. */
  readonly maxKeyBytes: number;
  /** The format allows tensor names of at most 64 bytes. */
  readonly maxTensorNameBytes: number;
  /** The format allows at most 4 dimensions. */
  readonly maxDimensions: number;
  /** Elements of one metadata array. */
  readonly maxArrayLength: number;
  /** Nesting depth of metadata arrays. */
  readonly maxArrayDepth: number;
  /** Longer strings are skipped, not kept. */
  readonly maxKeptStringBytes: number;
  /** Longer integer arrays are skipped, not kept. */
  readonly maxKeptArrayLength: number;
};

export const DEFAULT_LIMITS: GgufLimits = Object.freeze({
  maxHeadBytes: 256 * 1024 * 1024,
  maxMetadataCount: 10_000,
  maxTensorCount: 100_000,
  maxKeyBytes: 65_535,
  maxTensorNameBytes: 64,
  maxDimensions: 4,
  maxArrayLength: 16_777_216,
  maxArrayDepth: 4,
  maxKeptStringBytes: 65_536,
  maxKeptArrayLength: 4096,
});
