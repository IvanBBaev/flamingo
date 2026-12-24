import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { refusalReason } from '@memfit/net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CatalogueError,
  catalogueCandidates,
  checkAll,
  findCatalogue,
  loadCatalogue,
  loadCatalogueFile,
  modelUrl,
} from './index.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

describe('the shipped catalogue', () => {
  it('loads and passes the gate check', async () => {
    const models = await loadCatalogue(REPO_ROOT);
    expect(models.map((model) => model.id)).toEqual([
      'qwen3-1.7b-q4_k_m',
      'qwen3.6-35b-a3b-ud-q4_k_m',
    ]);
    expect(await checkAll({ repoRoot: REPO_ROOT })).toEqual({ ok: true, checked: 2, errors: [] });
  });

  it('has only URLs that net accepts for a model download', async () => {
    const urls = (await loadCatalogue(REPO_ROOT)).map((model) => modelUrl(model.source));
    expect(urls[0]).toBe(
      'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf',
    );
    for (const url of urls) expect(refusalReason(new URL(url), 'model-download')).toBeNull();
  });

  it('is found from the source layout and looked for next to the bundle directory', () => {
    expect(findCatalogue()).toBe(join(REPO_ROOT, 'catalogue', 'models.json'));
    const bundle = pathToFileURL('/opt/memfit/dist/memfit.mjs').href;
    expect(catalogueCandidates(bundle)[0]).toBe('/opt/memfit/catalogue/models.json');
  });
});

describe('modelUrl', () => {
  it('percent-encodes each path segment', () => {
    const source = {
      kind: 'huggingface',
      repo: 'owner/repo',
      revision: 'a'.repeat(40),
      file: 'sub dir/x#1?.gguf',
    } as const;
    expect(modelUrl(source, 'http://127.0.0.1:1/')).toBe(
      `http://127.0.0.1:1/owner/repo/resolve/${'a'.repeat(40)}/sub%20dir/x%231%3F.gguf`,
    );
  });
});

describe('a broken catalogue', () => {
  let root: string;
  const file = () => join(root, 'catalogue', 'models.json');
  const entry = (id: string, digit: string) => ({
    id,
    name: id,
    source: {
      kind: 'huggingface',
      repo: 'owner/repo',
      revision: digit.repeat(40),
      file: 'model.gguf',
    },
    sha256: digit.repeat(64),
    sizeBytes: 10,
    quantisation: 'Q4_K_M',
    licence: 'Apache-2.0',
    licenceUrl: 'https://example.org/LICENSE',
  });
  const write = (...models: unknown[]) =>
    writeFile(file(), JSON.stringify({ schema: 'memfit.catalogue/1', models }));

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'memfit-catalogue-'));
    await mkdir(join(root, 'catalogue'));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('is an error when it is missing or not JSON', async () => {
    const missing = await checkAll({ repoRoot: root });
    expect(missing).toMatchObject({ ok: false, checked: 0 });
    expect(missing.errors[0]).toMatch(/^catalogue\/models\.json: cannot be read/);
    await expect(loadCatalogue(root)).rejects.toMatchObject({ code: 'unreadable' });
    await writeFile(file(), '{');
    expect((await checkAll({ repoRoot: root })).errors[0]).toMatch(/not valid JSON/);
  });

  it('is reported with the path of each schema issue', async () => {
    await write(entry('a', 'a'), { ...entry('b', 'b'), sha256: 'short', sizeBytes: -1 });
    const report = await checkAll({ repoRoot: root });
    expect(report).toMatchObject({ ok: false, checked: 2 });
    expect(report.errors).toHaveLength(2);
    expect(report.errors.join('\n')).toMatch(/^catalogue\/models\.json: models\[1\]\.sha256: /m);
    const error: unknown = await loadCatalogueFile(file()).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(CatalogueError);
    expect((error as Error).message).toContain(`${file()}: models[1].sha256: `);
  });

  it('may not name a file or a sha256 twice', async () => {
    await write(entry('a', 'a'), { ...entry('b', 'a'), sha256: 'b'.repeat(64) });
    expect((await checkAll({ repoRoot: root })).errors).toEqual([
      'catalogue/models.json: models[1].source: the same file as models[0]',
    ]);
    await write(entry('a', 'a'), { ...entry('b', 'b'), sha256: 'a'.repeat(64) });
    expect((await checkAll({ repoRoot: root })).errors).toEqual([
      'catalogue/models.json: models[1].sha256: the same sha256 as models[0]',
    ]);
  });
});
