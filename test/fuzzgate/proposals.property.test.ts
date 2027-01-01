import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { approveProposal, dismissProposal, syncProposals } from '../../src/sentinel/lib/proposals.js';

const RUNS = { numRuns: 120 };
const risk = fc.record({
  id: fc.uuid(),
  projectKey: fc.constant('PAY'),
  type: fc.constantFrom('stalled', 'blocked'),
  severity: fc.constantFrom('high', 'medium'),
  issueKey: fc.constant('PAY-1'),
  title: fc.string({ minLength: 1, maxLength: 40 }),
});

describe('src/sentinel/lib/proposals.js', () => {
  it('creates one pending proposal per risk', () => {
    fc.assert(
      fc.property(fc.array(risk, { minLength: 1, maxLength: 8 }), (risks) => {
        const unique = [...new Map(risks.map((item) => [item.id, item])).values()];
        const next = syncProposals([], unique, [], '2020-01-01T00:00:00Z');
        expect(next).toHaveLength(unique.length);
        expect(next.every((proposal: { status: string }) => proposal.status === 'pending')).toBe(true);
      }),
      RUNS,
    );
  });

  it('keeps dismissed and applied proposals unchanged', () => {
    fc.assert(
      fc.property(risk, fc.constantFrom('dismissed', 'applied'), (item, status) => {
        const previous = { id: `proposal:${item.id}`, status, title: 'old' };
        const next = syncProposals([previous], [item], [], '2020-01-02T00:00:00Z');
        expect(next[0]).toEqual(previous);
      }),
      RUNS,
    );
  });

  it('approveProposal is idempotent only from pending or failed', () => {
    fc.assert(
      fc.property(fc.constantFrom('pending', 'failed'), fc.string({ minLength: 1 }), (status, actor) => {
        const approved = approveProposal({ id: 'p1', status }, actor, '2020-01-01T00:00:00Z');
        expect(approved.status).toBe('approved');
        expect(approved.decidedBy).toBe(actor);
        expect(() => approveProposal(approved, actor, '2020-01-02T00:00:00Z')).toThrow(/cannot be approved/);
      }),
      RUNS,
    );
  });

  it('dismissProposal rejects approved proposals', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (actor) => {
        const dismissed = dismissProposal({ id: 'p1', status: 'pending' }, actor, '2020-01-01T00:00:00Z');
        expect(dismissed.status).toBe('dismissed');
        expect(() => dismissProposal({ id: 'p1', status: 'approved' }, actor, '2020-01-01T00:00:00Z')).toThrow(/cannot be dismissed/);
      }),
      RUNS,
    );
  });

  it('never returns more than 100 proposals', () => {
    fc.assert(
      fc.property(fc.integer({ min: 101, max: 130 }), (count) => {
        const risks = Array.from({ length: count }, (_, i) => ({
          id: `r${i}`,
          projectKey: 'PAY',
          type: 'stalled',
          severity: 'low',
          issueKey: 'PAY-1',
          title: `t${i}`,
        }));
        expect(syncProposals([], risks, [], '2020-01-01T00:00:00Z').length).toBeLessThanOrEqual(100);
      }),
      RUNS,
    );
  });
});
