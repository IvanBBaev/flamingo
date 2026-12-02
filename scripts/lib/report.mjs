/**
 * Prints a checker report and returns the exit code for it.
 * @param {string} name
 * @param {{ ok: boolean, checked: number, errors: readonly string[] }} result
 * @returns {0 | 1}
 */
export function report(name, result) {
  for (const error of result.errors) console.error(`${name}: ${error}`);
  console.log(`${name}: ${result.ok ? 'ok' : 'FAILED'} (${result.checked} checked)`);
  return result.ok ? 0 : 1;
}
