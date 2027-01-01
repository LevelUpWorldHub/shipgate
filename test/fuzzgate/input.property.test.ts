import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseInput } from '../../src/app/input';
import { ShipGateError } from '../../src/domain/types';
import { MAX_BLAST_DEPTH } from '../../src/engine/rules';

const RUNS = { numRuns: 150 };
const issueKey = fc
  .tuple(
    fc.constantFrom('PAY', 'OPS', 'SHIP', 'AB'),
    fc.integer({ min: 1, max: 99999 }),
  )
  .map(([project, n]) => `${project}-${n}`);

describe('src/app/input.ts', () => {
  it('is deterministic for the same payload and trusted context', () => {
    fc.assert(
      fc.property(issueKey, fc.uuid(), (key, cloudId) => {
        const payload = { issueKey: key, fixture: true };
        const context = { cloudId };
        expect(parseInput(payload, context)).toEqual(parseInput(payload, context));
      }),
      RUNS,
    );
  });

  it('uppercases valid issue keys and derives the project key', () => {
    fc.assert(
      fc.property(issueKey, (key) => {
        const parsed = parseInput({ issueKey: key.toLowerCase() });
        expect(parsed.issueKey).toBe(key);
        expect(parsed.projectKey).toBe(key.split('-')[0]);
      }),
      RUNS,
    );
  });

  it('rejects numeric issue keys', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        try {
          parseInput({ issueKey: id });
          throw new Error('expected BAD_ISSUE_KEY');
        } catch (error) {
          expect(error).toBeInstanceOf(ShipGateError);
          expect((error as ShipGateError).code).toBe('BAD_ISSUE_KEY');
        }
      }),
      RUNS,
    );
  });

  it('returns the trusted cloud id and rejects a mismatched payload cloud id', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), (trusted, other) => {
        fc.pre(trusted !== other);
        expect(parseInput({}, { cloudId: trusted }).cloudId).toBe(trusted);
        expect(parseInput({ cloudId: trusted }, { cloudId: trusted }).cloudId).toBe(trusted);
        try {
          parseInput({ cloudId: other }, { cloudId: trusted });
          throw new Error('expected BAD_CLOUD_ID');
        } catch (error) {
          expect((error as ShipGateError).code).toBe('BAD_CLOUD_ID');
        }
        try {
          parseInput({ cloudId: trusted }, {});
          throw new Error('expected BAD_CLOUD_ID');
        } catch (error) {
          expect((error as ShipGateError).code).toBe('BAD_CLOUD_ID');
        }
      }),
      RUNS,
    );
  });

  it('accepts maxDepth only inside 0..MAX_BLAST_DEPTH and ignores nowIso unless fixture is boolean true', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_BLAST_DEPTH }), fc.integer(), fc.string(), (ok, raw, nowIso) => {
        expect(parseInput({ maxDepth: ok }).maxDepth).toBe(ok);
        if (!Number.isInteger(raw) || raw < 0 || raw > MAX_BLAST_DEPTH) {
          try {
            parseInput({ maxDepth: raw });
            throw new Error('expected BAD_DEPTH');
          } catch (error) {
            expect((error as ShipGateError).code).toBe('BAD_DEPTH');
          }
        }
        expect(parseInput({ fixture: 'true', nowIso }).nowIso).toBeNull();
        expect(parseInput({ fixture: true, nowIso }).fixture).toBe(true);
      }),
      RUNS,
    );
  });
});
