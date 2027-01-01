import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createMemoryStore } from '../../src/sentinel/lib/store.js';

const RUNS = { numRuns: 80 };

describe('src/sentinel/lib/store.js', () => {
  it('round-trips config through save and get', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom('PAY', 'OPS'), { maxLength: 4 }), async (projects) => {
        const store = createMemoryStore();
        const saved = await store.saveConfig({ projects, spaceKey: 'TEAM' });
        expect(await store.getConfig()).toEqual(saved);
        expect(saved.projects).toEqual(projects);
      }),
      RUNS,
    );
  });

  it('clones values so later mutation cannot leak into the store', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), async (spaceKey) => {
        const store = createMemoryStore();
        const saved = await store.saveConfig({ spaceKey, projects: ['PAY'] });
        saved.projects.push('HACK');
        expect((await store.getConfig()).projects).toEqual(['PAY']);
      }),
      RUNS,
    );
  });

  it('caps stored proposals at 100', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 101, max: 120 }), async (count) => {
        const store = createMemoryStore();
        const proposals = Array.from({ length: count }, (_, i) => ({ id: `p${i}` }));
        await store.saveProposals('PAY', proposals);
        expect((await store.listProposals('PAY')).length).toBe(100);
      }),
      RUNS,
    );
  });

  it('acquires a lock once until it expires or is released', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 30 }), async (ttl) => {
        const store = createMemoryStore();
        const now = 1_000_000;
        expect(await store.acquireLock('scan', ttl, now)).toBe(true);
        expect(await store.acquireLock('scan', ttl, now + 1)).toBe(false);
        expect(await store.acquireLock('scan', ttl, now + ttl * 1000 + 1)).toBe(true);
        await store.releaseLock('scan');
        expect(await store.acquireLock('scan', ttl, now)).toBe(true);
      }),
      RUNS,
    );
  });

  it('gives appended audit entries unique ids', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 8 }), async (count) => {
        const store = createMemoryStore();
        const ids = [];
        for (let i = 0; i < count; i += 1) {
          const entry = await store.appendAudit('PAY', { at: 't', action: 'scan', outcome: 'ok' });
          ids.push(entry.id);
        }
        expect(new Set(ids).size).toBe(count);
      }),
      RUNS,
    );
  });
});
