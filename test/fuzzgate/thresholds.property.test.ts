import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DEFAULT_THRESHOLDS, sanitizeThresholds } from '../../src/sentinel/lib/thresholds.js';

const RUNS = { numRuns: 200 };
const LIMITS: Record<string, [number, number]> = {
  stalledInProgressDays: [1, 30],
  stalledTodoDays: [1, 30],
  overloadIssueCount: [2, 40],
  overloadStoryPoints: [3, 200],
  scopePointsIncrease: [1, 50],
  scopePointsRatio: [1.05, 5],
  scopeAddedGraceHours: [0, 168],
  sprintSlippage: [0.05, 0.8],
  sprintElapsedMin: [0.1, 0.9],
  graphOverloadCount: [5, 50],
};

describe('src/sentinel/lib/thresholds.js', () => {
  it('returns the defaults for empty or non-numeric input', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant({}), fc.constant(null), fc.constant(undefined), fc.string(), fc.integer()), (input) => {
        expect(sanitizeThresholds(input as never)).toEqual(DEFAULT_THRESHOLDS);
      }),
      RUNS,
    );
  });

  it('clamps every known setting into its documented range', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.constantFrom(...Object.keys(LIMITS)), fc.oneof(fc.double({ noNaN: true }), fc.integer())), (input) => {
        const next = sanitizeThresholds(input);
        for (const [key, [min, max]] of Object.entries(LIMITS)) {
          expect(next[key]).toBeGreaterThanOrEqual(min);
          expect(next[key]).toBeLessThanOrEqual(max);
        }
      }),
      RUNS,
    );
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.oneof(fc.double(), fc.string(), fc.constant(null))), (input) => {
        const once = sanitizeThresholds(input);
        expect(sanitizeThresholds(once)).toEqual(once);
      }),
      RUNS,
    );
  });

  it('ignores unknown keys', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), fc.integer(), (key, value) => {
        fc.pre(!(key in DEFAULT_THRESHOLDS));
        expect(sanitizeThresholds({ [key]: value })).toEqual(DEFAULT_THRESHOLDS);
      }),
      RUNS,
    );
  });

  it('keeps in-range numeric strings and treats blanks as defaults', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 40 }), (count) => {
        expect(sanitizeThresholds({ overloadIssueCount: String(count) }).overloadIssueCount).toBe(count);
        expect(sanitizeThresholds({ overloadIssueCount: '  ' }).overloadIssueCount).toBe(DEFAULT_THRESHOLDS.overloadIssueCount);
        expect(sanitizeThresholds({ overloadIssueCount: 'nope' }).overloadIssueCount).toBe(DEFAULT_THRESHOLDS.overloadIssueCount);
      }),
      RUNS,
    );
  });
});
