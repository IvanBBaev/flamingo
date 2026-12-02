import pkg from '../package.json' with { type: 'json' };

// Set by scripts/bundle.mjs (from MEMFIT_VERSION at release time); absent when run from source.
declare const __MEMFIT_VERSION__: string | undefined;

export const VERSION: string =
  typeof __MEMFIT_VERSION__ === 'string' ? __MEMFIT_VERSION__ : pkg.version;
