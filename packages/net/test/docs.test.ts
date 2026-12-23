import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { netOutcomeSchema } from '@memfit/contracts';
import {
  ALLOWED_REQUEST_HEADERS,
  OUTBOUND_CALLS,
  USER_AGENT,
  defaultLogPath,
} from '../src/index.ts';

// docs/privacy.md lists every outbound call (W1-07). The table in its §2 is compared with
// the registry the client enforces, so a new call cannot ship undocumented.
const DOC = readFileSync(new URL('../../../docs/privacy.md', import.meta.url), 'utf8');

const cells = (row: string): string[] =>
  row
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
const ticked = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');

/** The rows of the table whose first column is "Purpose". */
function documentedCalls(): { purpose: string; command: string; hosts: string[] }[] {
  const lines = DOC.split('\n');
  const header = lines.findIndex((line) => line.startsWith('| Purpose |'));
  if (header < 0) throw new Error('docs/privacy.md has no table of outbound calls');
  const rows: string[] = [];
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(line);
  }
  return rows.map((row) => {
    const [purpose = '', command = '', hosts = ''] = cells(row);
    return {
      purpose: ticked(purpose)[0] ?? '',
      command: ticked(command)[0] ?? '',
      hosts: ticked(hosts),
    };
  });
}

describe('docs/privacy.md', () => {
  it('lists exactly the outbound calls the client can make, with their hosts', () => {
    expect(documentedCalls()).toEqual(
      OUTBOUND_CALLS.map(({ purpose, command, hosts }) => ({
        purpose,
        command,
        hosts: [...hosts],
      })),
    );
  });

  it('names the call log, the user agent and the request headers a call may carry', () => {
    expect(DOC).toContain(defaultLogPath('~'));
    expect(DOC).toContain(`\`User-Agent: ${USER_AGENT}\``);
    const lower = DOC.toLowerCase();
    for (const header of ALLOWED_REQUEST_HEADERS) expect(lower, header).toContain(`\`${header}\``);
  });

  it('names every outcome a log line can have', () => {
    for (const outcome of netOutcomeSchema.options)
      expect(DOC, outcome).toContain(`\`${outcome}\``);
  });
});
