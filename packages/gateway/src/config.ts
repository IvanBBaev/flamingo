import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  GATEWAY_CONFIG_SCHEMA_ID,
  gatewayConfigSchema,
  type GatewayConfig,
} from '@memfit/contracts';
import { z } from 'zod';
import { errnoOf, GatewayError, messageOf } from './errors.ts';

/** Used when `~/.memfit/config.json` does not exist. */
export const DEFAULT_GATEWAY_CONFIG: GatewayConfig = {
  schema: GATEWAY_CONFIG_SCHEMA_ID,
  port: null,
  allowedOrigins: [],
  limits: {
    requestBytes: 64 * 1024 * 1024,
    headerBytes: 16 * 1024,
    concurrentStreams: 8,
  },
};

/** `<home>/.memfit/config.json`. */
export function defaultConfigPath(home: string = homedir()): string {
  return join(home, '.memfit', 'config.json');
}

/** Checks a config; a bad one is an error, never replaced by the defaults. */
export function parseGatewayConfig(value: unknown, source = 'gateway config'): GatewayConfig {
  const parsed = gatewayConfigSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new GatewayError(
    'config-invalid',
    `${source} is not valid:\n${z.prettifyError(parsed.error)}`,
  );
}

/** Reads the config file; the defaults apply only when there is no file. */
export async function loadGatewayConfig(
  path: string = defaultConfigPath(),
): Promise<GatewayConfig> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (errnoOf(error) === 'ENOENT') return DEFAULT_GATEWAY_CONFIG;
    throw new GatewayError('config-invalid', `cannot read ${path}: ${messageOf(error)}`, {
      cause: error,
    });
  }
  return parseGatewayConfig(value, path);
}
