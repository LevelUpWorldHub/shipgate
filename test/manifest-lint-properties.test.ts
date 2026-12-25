import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import yaml from 'js-yaml';

// Property backfill for fix commit 4345d3e ("forge: record registered app id and fix
// manifest lint for deploy"). The fix restored four deploy invariants that forge lint
// and the Forge bundler enforce:
//   1. app.id is the registered Forge app ARI, never missing or a placeholder.
//   2. Every module key is unique across the whole manifest and every function key is
//      at most 23 characters (action keys used to double as function keys).
//   3. The read:label:confluence scope is granted for GET /labels.
//   4. tsconfig keeps noEmit false so the Forge ts-loader can emit the bundle.

const REGISTERED_APP_ID = 'ari:cloud:ecosystem::app/6e53dcc7-4242-4911-bd15-cf574d17aa69';
const MAX_FUNCTION_KEY_LENGTH = 23;
const APP_ID_PATTERN = /^ari:cloud:ecosystem::app\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PLACEHOLDER_IDS = new Set([
  'ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000001',
  'ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000',
]);

interface Entry {
  module: string;
  key: string;
}

interface Manifest {
  app?: { id?: string };
  modules: Record<string, unknown>;
  permissions: { scopes: string[] };
}

const manifest = yaml.load(readFileSync('manifest.yml', 'utf8')) as Manifest;

function moduleEntries(m: Manifest): Entry[] {
  const entries: Entry[] = [];
  for (const [module, value] of Object.entries(m.modules)) {
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      const key = (item as { key?: unknown } | null)?.key;
      if (typeof key === 'string') entries.push({ module, key });
    }
  }
  return entries;
}

const entries = moduleEntries(manifest);
const functionKeys = entries.filter((e) => e.module === 'function').map((e) => e.key);

describe('manifest lint invariants restored by 4345d3e', () => {
  it('carries the registered Forge app id (4345d3e)', () => {
    const id = manifest.app?.id;
    expect(id).toBe(REGISTERED_APP_ID);
    expect(APP_ID_PATTERN.test(id ?? '')).toBe(true);
    expect(PLACEHOLDER_IDS.has(id ?? '')).toBe(false);
  });

  it('keeps every module key unique across the manifest (4345d3e)', async () => {
    expect(entries.length).toBeGreaterThan(1);
    await fc.assert(
      fc.property(
        fc.nat({ max: entries.length - 1 }),
        fc.nat({ max: entries.length - 1 }),
        (i: number, j: number) => i === j || entries[i].key !== entries[j].key,
      ),
      { numRuns: 500 },
    );
  });

  it('keeps every function key within 23 characters (4345d3e)', async () => {
    expect(functionKeys.length).toBeGreaterThan(0);
    await fc.assert(
      fc.property(fc.constantFrom(...functionKeys), (key: string) => key.length > 0 && key.length <= MAX_FUNCTION_KEY_LENGTH),
      { numRuns: 200 },
    );
  });

  it('grants read:label:confluence for GET /labels (4345d3e)', () => {
    expect(manifest.permissions.scopes).toContain('read:label:confluence');
  });

  it('keeps tsconfig noEmit false so the Forge ts-loader can bundle (4345d3e)', () => {
    // tsc --showConfig resolves extends and prints the effective options as JSON.
    const shown = execFileSync('npx', ['tsc', '--showConfig', '-p', 'tsconfig.json'], { encoding: 'utf8' });
    const effective = JSON.parse(shown) as { compilerOptions?: { noEmit?: boolean } };
    expect(effective.compilerOptions?.noEmit ?? false).toBe(false);
  });
});
