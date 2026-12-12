import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Regression guard for e108759 (fix(deps)): the lockfile must never resolve a patched
// dependency back to a vulnerable version. Minimum safe versions per major line,
// taken from the lockfile as fixed in e108759.
const MIN_SAFE: Record<string, string> = {
  "linkify-it@5": "5.0.2",
  "prosemirror-view@1": "1.44.1"
};

const cmp = (a: string, b: string): number => {
  const x = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const y = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

const lockPath = fileURLToPath(new URL('../package-lock.json', import.meta.url));
const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as { packages: Record<string, { version?: string }> };

describe('dependency security regression (e108759)', () => {
  it('no patched dependency resolves below its minimum safe version', () => {
    const bad: string[] = [];
    for (const [p, v] of Object.entries(lock.packages)) {
      if (!p || !v.version) continue;
      const name = p.split('node_modules/').pop() as string;
      const major = v.version.split('.')[0];
      const min = MIN_SAFE[name + '@' + major];
      if (min && cmp(v.version, min) < 0) bad.push(p + '@' + v.version + ' < ' + min);
    }
    expect(bad).toEqual([]);
  });

  it('lockfile still contains every guarded package line', () => {
    const seen = new Set<string>();
    for (const [p, v] of Object.entries(lock.packages)) {
      if (!p || !v.version) continue;
      seen.add(p.split('node_modules/').pop() + '@' + v.version.split('.')[0]);
    }
    const missing = Object.keys(MIN_SAFE).filter((k) => !seen.has(k));
    expect(missing).toEqual([]);
  });
});
