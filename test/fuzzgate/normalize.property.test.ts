import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  baselinesFromSnapshot,
  belongsToProject,
  MAX_STORY_POINTS,
  normalizeIssue,
  normalizeSprint,
  readStoryPoints,
} from '../../src/sentinel/lib/normalize.js';

const RUNS = { numRuns: 150 };

describe('src/sentinel/lib/normalize.js', () => {
  it('keeps story points only inside 0..MAX_STORY_POINTS', () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true }), (points) => {
        const got = readStoryPoints({ customfield_10016: points });
        if (points >= 0 && points <= MAX_STORY_POINTS) expect(got).toBe(points);
        else expect(got).toBeNull();
      }),
      RUNS,
    );
  });

  it('returns null for missing or non-object fields', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(null), fc.constant(undefined), fc.string(), fc.integer(), fc.array(fc.anything())), (fields) => {
        expect(readStoryPoints(fields, 'customfield_10016')).toBeNull();
      }),
      RUNS,
    );
  });

  it('belongsToProject is true only for matching normalized keys', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9999 }), (n) => {
        const issue = { key: `PAY-${n}`, fields: { project: { key: 'PAY' } } };
        expect(belongsToProject(issue, 'PAY')).toBe(true);
        expect(belongsToProject(issue, 'pay')).toBe(true);
        expect(belongsToProject(issue, 'OPS')).toBe(false);
        expect(belongsToProject({ key: `pay-${n}`, fields: { project: { key: 'PAY' } } }, 'PAY')).toBe(false);
      }),
      RUNS,
    );
  });

  it('normalizeIssue is deterministic and copies the issue key', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5000 }), fc.string(), (n, summary) => {
        const issue = { id: n, key: `PAY-${n}`, fields: { summary, status: { name: 'To Do', statusCategory: { key: 'new' } } } };
        expect(normalizeIssue(issue)).toEqual(normalizeIssue(issue));
        expect(normalizeIssue(issue).key).toBe(`PAY-${n}`);
        expect(normalizeIssue(issue).summary).toBe(summary);
      }),
      RUNS,
    );
  });

  it('normalizeSprint(null) is null and baselines skip unestimated issues', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 0, max: 20 }), (n, points) => {
        expect(normalizeSprint(null)).toBeNull();
        const baselines = baselinesFromSnapshot({
          issues: [
            { key: `PAY-${n}`, storyPoints: points },
            { key: `PAY-${n + 1}`, storyPoints: null },
          ],
        });
        expect(baselines[`PAY-${n}`]).toEqual({ storyPoints: points });
        expect(baselines[`PAY-${n + 1}`]).toBeUndefined();
      }),
      RUNS,
    );
  });
});
