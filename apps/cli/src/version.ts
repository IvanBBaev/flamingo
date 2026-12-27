import * as contracts from '@memfit/contracts';
import pkg from '../package.json' with { type: 'json' };

// Set by scripts/bundle.mjs (from MEMFIT_VERSION at release time); absent when run from source.
declare const __MEMFIT_VERSION__: string | undefined;

export const VERSION: string =
  typeof __MEMFIT_VERSION__ === 'string' ? __MEMFIT_VERSION__ : pkg.version;

/** What `memfit --version --json` prints. */
export type VersionInfo = {
  readonly memfit: string;
  readonly node: string;
  readonly platform: string;
  readonly arch: string;
  /** Contract name to version, e.g. `benchRecord: 0`; 0 is a contract that may still change. */
  readonly contracts: Readonly<Record<string, number>>;
};

const MARKER = '_CONTRACT_VERSION';

/** Every `*_CONTRACT_VERSION` that `@memfit/contracts` exports, so a new one cannot be missed. */
function contractVersions(): Record<string, number> {
  const versions: Record<string, number> = {};
  for (const [name, value] of Object.entries(contracts)) {
    if (!name.endsWith(MARKER) || typeof value !== 'number') continue;
    const key = name
      .slice(0, -MARKER.length)
      .toLowerCase()
      .replaceAll(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
    versions[key] = value;
  }
  return versions;
}

export function versionInfo(): VersionInfo {
  return {
    memfit: VERSION,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    contracts: contractVersions(),
  };
}
