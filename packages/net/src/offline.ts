let offline = false;

/**
 * Turns every client of this process offline, whatever `offline` it was created with and
 * whenever it was created. There is no way back: code that runs later cannot undo what the
 * user asked for at the start (`memfit --offline`, `MEMFIT_OFFLINE=1`).
 */
export function forceOffline(): void {
  offline = true;
}

/** True after `forceOffline()`. */
export function isForcedOffline(): boolean {
  return offline;
}
