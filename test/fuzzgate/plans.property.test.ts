import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildOperations } from '../../src/sentinel/lib/plans.js';

const RUNS = { numRuns: 80 };

describe('src/sentinel/lib/plans.js', () => {
  it('refuses proposals that are not approved', () => {
    fc.assert(
      fc.property(fc.constantFrom('pending', 'dismissed', 'applied', 'failed'), (status) => {
        expect(() => buildOperations({ id: 'p1', status, issueKey: 'PAY-1', fix: { kind: 'comment', issueKey: 'PAY-1' } })).toThrow(/approved/);
      }),
      RUNS,
    );
  });

  it('builds a comment operation for an approved comment fix', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), (text) => {
        const ops = buildOperations({
          id: 'p1',
          status: 'approved',
          issueKey: 'PAY-1',
          projectKey: 'PAY',
          fix: { kind: 'comment', issueKey: 'PAY-1', text },
        }, { allowedIssueKeys: ['PAY-1'], projectKey: 'PAY' });
        expect(ops).toHaveLength(1);
        expect(ops[0]).toMatchObject({ op: 'comment', issueKey: 'PAY-1', text });
      }),
      RUNS,
    );
  });

  it('requires an account id for reassignment', () => {
    fc.assert(
      fc.property(fc.constant(null), () => {
        expect(() =>
          buildOperations({
            id: 'p1',
            status: 'approved',
            issueKey: 'PAY-1',
            projectKey: 'PAY',
            fix: { kind: 'reassign', issueKey: 'PAY-1' },
          }, { allowedIssueKeys: ['PAY-1'], projectKey: 'PAY' }),
        ).toThrow(/account id/);
      }),
      RUNS,
    );
  });

  it('rejects a target issue outside the proposal project', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99 }), (n) => {
        expect(() =>
          buildOperations({
            id: 'p1',
            status: 'approved',
            issueKey: `OPS-${n}`,
            projectKey: 'PAY',
            fix: { kind: 'comment', issueKey: `OPS-${n}`, text: 'x' },
          }, { allowedIssueKeys: [`OPS-${n}`], projectKey: 'PAY' }),
        ).toThrow(/outside the proposal/);
      }),
      RUNS,
    );
  });

  it('always ends mutating fixes with a comment on the target issue', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 3, maxLength: 12 }), (accountId) => {
        const ops = buildOperations({
          id: 'p1',
          status: 'approved',
          issueKey: 'PAY-1',
          projectKey: 'PAY',
          fix: { kind: 'reassign', issueKey: 'PAY-1', accountId },
        }, { allowedIssueKeys: ['PAY-1'], projectKey: 'PAY' });
        expect(ops[0]).toMatchObject({ op: 'assign', issueKey: 'PAY-1', accountId });
        expect(ops.at(-1)).toMatchObject({ op: 'comment', issueKey: 'PAY-1' });
      }),
      RUNS,
    );
  });
});
