import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { assertLoopback, joinUrl } from '../client/index.ts';

/** Stored as `engine.servedModel` when the engine gave no usable name. */
export const UNKNOWN_MODEL = 'unknown';

/** An engine that is ready answers this at once; a run does not wait longer for it. */
export const SERVED_MODEL_TIMEOUT_MS = 5000;

/** A name the engine uses for a file, as opposed to an alias or a hub id such as `org/model`. */
function isPath(name: string): boolean {
  return isAbsolute(name) || /^(?:~|\.\.?)\//.test(name) || /\.gguf$/i.test(name);
}

/** The absolute paths under which `model` can be known: as given, and with links resolved. */
async function spellings(model: string): Promise<string[]> {
  const given = resolve(model);
  const real = await realpath(given).catch(() => given);
  const parent = await realpath(dirname(given)).catch(() => dirname(given));
  return [given, real, join(parent, basename(given))];
}

/**
 * Whether the path `name` is `model`, or a file inside the directory `model`. Only strings are
 * compared: the path an engine names is never opened.
 */
async function names(name: string, model: string): Promise<boolean> {
  const known = await spellings(model);
  const absolute = name.startsWith('~/') ? join(homedir(), name.slice(2)) : name;
  if (!isAbsolute(absolute)) return known.some((path) => basename(path) === basename(name));
  const path = resolve(absolute);
  return known.some((own) => path === own || path.startsWith(`${own}/`));
}

/** Why a run is not a measurement of `model`: the engine names another file. */
export async function servedModelReason(
  name: string | null,
  model: string,
): Promise<string | undefined> {
  if (name === null || !isPath(name) || (await names(name, model))) return undefined;
  return `engine serves another model: ${name}`;
}

/** The non-empty `data[].id` of an OpenAI model list. */
function listed(body: unknown): string[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((entry: unknown) => {
    const id = (entry as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id.trim() !== '' ? [id] : [];
  });
}

/**
 * One `GET <apiBase>/models`: the name the engine serves `model` under, or null when it does not
 * say. Some engines list every model they could load; of several names only one that is the path
 * of `model` tells which one is served. Never throws for what an engine answers.
 */
export async function askServedModel(
  apiBase: string,
  model: string,
  signal?: AbortSignal,
  timeoutMs = SERVED_MODEL_TIMEOUT_MS,
): Promise<string | null> {
  const url = joinUrl(apiBase, 'models');
  assertLoopback(url);
  const timeout = AbortSignal.timeout(timeoutMs);
  let ids: string[];
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      // A redirect could leave the loopback host.
      redirect: 'error',
      signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    ids = listed(await response.json());
  } catch {
    return null;
  }
  if (ids.length === 1) return ids[0] ?? null;
  for (const id of ids) if (isPath(id) && (await names(id, model))) return id;
  return null;
}
