import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as contracts from '../src/index.ts';

// Every contract frozen at v1 has a document it accepts and one it rejects (W0-01a, W0-01c). The
// invalid fixture differs from the valid one in exactly the place named here.
const FROZEN: readonly { name: string; schema: z.ZodType; invalidAt: string }[] = [
  { name: 'gguf-summary', schema: contracts.ggufSummarySchema, invalidAt: 'experts.usedPerToken' },
  { name: 'memory-breakdown', schema: contracts.memoryBreakdownSchema, invalidAt: 'totalBytes' },
  { name: 'net-call', schema: contracts.netCallSchema, invalidAt: 'path' },
  { name: 'catalogue-entry', schema: contracts.catalogueEntrySchema, invalidAt: 'source.revision' },
  { name: 'catalogue', schema: contracts.catalogueSchema, invalidAt: 'models' },
  { name: 'gateway-config', schema: contracts.gatewayConfigSchema, invalidAt: 'allowedOrigins.0' },
];

function fixture(name: string): Record<string, unknown> {
  const url = new URL(`./fixtures/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>;
}

function issuePaths(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
}

describe.each(FROZEN)('$name', ({ name, schema, invalidAt }) => {
  it('accepts the valid fixture unchanged', () => {
    const valid = fixture(`${name}.valid`);
    expect(schema.parse(valid)).toEqual(valid);
  });

  it('rejects the invalid fixture where it is wrong', () => {
    expect(issuePaths(schema, fixture(`${name}.invalid`))).toEqual([invalidAt]);
  });

  it('rejects an unknown field', () => {
    expect(issuePaths(schema, { ...fixture(`${name}.valid`), extra: 1 })).toEqual(['']);
  });
});

describe('GgufSummary', () => {
  const valid = fixture('gguf-summary.valid');

  it('accepts a dense model', () => {
    expect(contracts.ggufSummarySchema.safeParse({ ...valid, experts: null }).success).toBe(true);
  });

  it('rejects sizes that contradict each other', () => {
    const schema = contracts.ggufSummarySchema;
    expect(issuePaths(schema, { ...valid, fileBytes: 1 })).toEqual(['tensorBytes']);
    expect(
      issuePaths(schema, { ...valid, experts: { count: 128, usedPerToken: 8, bytes: 2 ** 40 } }),
    ).toEqual(['experts.bytes']);
    expect(
      issuePaths(schema, {
        ...valid,
        attention: { headCount: 4, headCountKv: 32, keyLength: 128, valueLength: 128 },
      }),
    ).toEqual(['attention.headCountKv']);
  });
});

describe('MemoryBreakdown', () => {
  const valid = fixture('memory-breakdown.valid');

  it('rejects experts larger than the weights and a rule without a version', () => {
    const schema = contracts.memoryBreakdownSchema;
    expect(issuePaths(schema, { ...valid, expertBytes: 2 ** 40 })).toEqual(['expertBytes']);
    expect(issuePaths(schema, { ...valid, rule: 'gguf-estimate' })).toEqual(['rule']);
  });
});

describe('NetCall', () => {
  const valid = fixture('net-call.valid');
  const paths = (change: Record<string, unknown>) =>
    issuePaths(contracts.netCallSchema, { ...valid, ...change });

  it('gives a status to a response and to nothing else', () => {
    expect(paths({ outcome: 'response', status: null })).toEqual(['status']);
    for (const outcome of ['error', 'refused-offline', 'refused-host']) {
      expect(paths({ outcome, status: 200 })).toEqual(['status']);
      expect(paths({ outcome, status: null })).toEqual([]);
    }
  });

  it('rejects whatever could carry a credential or a prompt', () => {
    expect(paths({ path: '/v1/models#token' })).toEqual(['path']);
    expect(paths({ host: 'user:secret@models.example.org' })).toEqual(['host']);
    expect(paths({ headers: { authorization: 'x' } })).toEqual(['']);
    expect(paths({ body: 'prompt' })).toEqual(['']);
  });

  it('accepts a loopback host with a port and an IPv6 literal', () => {
    expect(paths({ scheme: 'http', host: '127.0.0.1:8080' })).toEqual([]);
    expect(paths({ scheme: 'http', host: '[::1]:8080' })).toEqual([]);
    expect(paths({ host: 'Models.Example.org' })).toEqual(['host']);
  });
});

describe('CatalogueEntry', () => {
  const valid = fixture('catalogue-entry.valid');
  const source = valid['source'] as Record<string, unknown>;
  const paths = (change: Record<string, unknown>) =>
    issuePaths(contracts.catalogueEntrySchema, { ...valid, ...change });

  it('rejects a path that leaves the repository', () => {
    for (const file of ['../model.gguf', 'a/../../model.gguf', './model.gguf', '/abs/model.gguf']) {
      expect(paths({ source: { ...source, file } }), file).toEqual(['source.file']);
    }
    expect(paths({ source: { ...source, file: 'q4/model-Q4_K_M.gguf' } })).toEqual([]);
    expect(paths({ source: { ...source, file: 'model.bin' } })).toEqual(['source.file']);
  });

  it('rejects a licence outside ADR 0007 §5 and an http licence link', () => {
    expect(paths({ licence: 'CC-BY-NC-4.0' })).toEqual(['licence']);
    expect(paths({ licenceUrl: 'http://models.example.org/LICENSE' })).toEqual(['licenceUrl']);
  });

  it('rejects an upper-case digest and an id that is not lower case', () => {
    expect(paths({ sha256: 'CD'.repeat(32) })).toEqual(['sha256']);
    expect(paths({ id: 'Example' })).toEqual(['id']);
  });
});

describe('GatewayConfig', () => {
  const valid = fixture('gateway-config.valid');
  const paths = (change: Record<string, unknown>) =>
    issuePaths(contracts.gatewayConfigSchema, { ...valid, ...change });

  it('has no bind address and no token', () => {
    for (const field of ['host', 'bind', 'address', 'token', 'apiKey']) {
      expect(paths({ [field]: '0.0.0.0' }), field).toEqual(['']);
    }
  });

  it('accepts origins as a browser sends them', () => {
    for (const origin of [
      'http://localhost:3000',
      'https://app.example.org',
      'http://[::1]:8080',
      'http://my_app.test',
      'vscode-webview://0abc',
      'https://app.example.org:80',
    ]) {
      expect(paths({ allowedOrigins: [origin] }), origin).toEqual([]);
    }
    expect(paths({ allowedOrigins: [] })).toEqual([]);
  });

  it('rejects an origin that is open to every page or can never match', () => {
    for (const origin of [
      '*',
      'null',
      '',
      'https://*.example.org',
      'https://app.example.org/',
      'https://App.example.org',
      'https://user@app.example.org',
      'https://app.example.org:443',
      'http://localhost:80',
      'http://[::1]:80',
      'http://localhost:65536',
      'localhost:3000',
    ]) {
      expect(paths({ allowedOrigins: [origin] }), origin).toEqual(['allowedOrigins.0']);
    }
  });

  it('takes a fixed port or null for a random one', () => {
    expect(paths({ port: null })).toEqual([]);
    for (const port of [0, 65_536, 80.5, '8080']) expect(paths({ port })).toEqual(['port']);
  });

  it('requires every cap to be a positive whole number', () => {
    const limits = valid['limits'] as Record<string, unknown>;
    for (const cap of Object.keys(limits)) {
      for (const value of [0, -1, 1.5, null, undefined]) {
        expect(paths({ limits: { ...limits, [cap]: value } }), cap).toEqual([`limits.${cap}`]);
      }
    }
  });
});

describe('freeze state', () => {
  const FROZEN_FILES = ['GGUF', 'NET', 'CATALOGUE', 'GATEWAY'];

  it('marks gguf, net, catalogue and gateway as v1 and every other contract as v0', () => {
    const markers = Object.entries(contracts).filter(([key]) => key.endsWith('_CONTRACT_VERSION'));
    for (const [key, version] of markers) {
      const frozen = FROZEN_FILES.includes(key.replace('_CONTRACT_VERSION', ''));
      expect(version, key).toBe(frozen ? 1 : 0);
    }
    expect(markers.filter(([, version]) => version === 1)).toHaveLength(FROZEN_FILES.length);
  });

  it('ends the schema id of a frozen document in /1 and of every other in /0', () => {
    const ids = Object.entries(contracts).filter(([key]) => key.endsWith('_SCHEMA_ID'));
    for (const [key, id] of ids) {
      const frozen = [
        'NET_CALL_SCHEMA_ID',
        'CATALOGUE_SCHEMA_ID',
        'GATEWAY_CONFIG_SCHEMA_ID',
      ].includes(key);
      expect(id, key).toMatch(frozen ? /\/1$/ : /\/0$/);
    }
  });
});
