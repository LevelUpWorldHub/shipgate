import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { fallbackExplanation, fixSummary } from '../../src/sentinel/lib/fallback.js';

const RUNS = { numRuns: 100 };

describe('src/sentinel/lib/fallback.js', () => {
  it('returns a fallback source and the original fix object', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), (title) => {
        const risk = { id: 'r1', type: 'stalled', issueKey: 'PAY-1', title, evidence: { status: 'In Progress', updatedDays: 4 } };
        const got = fallbackExplanation(risk);
        expect(got.source).toBe('fallback');
        expect(got.riskId).toBe('r1');
        expect(got.fix.kind).toBe('comment');
      }),
      RUNS,
    );
  });

  it('caps explanation and fix summary lengths', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 80 }), (title) => {
        const got = fallbackExplanation({ id: 'r1', type: 'blocked', issueKey: 'PAY-1', title, evidence: { blockers: [] } });
        expect(got.explanation.length).toBeLessThanOrEqual(600);
        expect(got.fixSummary.length).toBeLessThanOrEqual(300);
      }),
      RUNS,
    );
  });

  it('describes a reassignment with the issue key', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20 }), (assigneeName) => {
        const summary = fixSummary({ kind: 'reassign', issueKey: 'PAY-1', assigneeName }, { title: 't' });
        expect(summary.includes('PAY-1')).toBe(true);
        expect(summary.includes(assigneeName)).toBe(true);
      }),
      RUNS,
    );
  });

  it('uses the default review sentence when no fix is present', () => {
    fc.assert(
      fc.property(fc.string(), (title) => {
        expect(fixSummary(null, { title })).toBe('Review this with the team before changing the sprint.');
      }),
      RUNS,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20 }), (title) => {
        const risk = { id: 'r1', type: 'sprint_goal', title, evidence: { elapsed: 0.5, done: 1, total: 2 } };
        expect(fallbackExplanation(risk)).toEqual(fallbackExplanation(risk));
      }),
      RUNS,
    );
  });
});
