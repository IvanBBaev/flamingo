/**
 * `@memfit/gguf-meta`: a bounds-checked reader for the head of a GGUF file (feature F12).
 * It reads the header, the metadata and the tensor index, never the weights; it rejects a
 * file that is truncated, announces more than it holds or contradicts itself, always with a
 * `GgufError`; and it estimates the memory a model needs at a context length.
 */
export * from './breakdown.ts';
export * from './errors.ts';
export * from './limits.ts';
export * from './parse.ts';
export * from './read.ts';
export * from './summary.ts';
