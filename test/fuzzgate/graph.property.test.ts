import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { assignedWorkQuery, deliveryQuery, readAssignedWork, readDelivery } from '../../src/sentinel/lib/graph.js';

const RUNS = { numRuns: 120 };

describe('src/sentinel/lib/graph.js', () => {
  it('returns stable GraphQL documents', () => {
    fc.assert(
      fc.property(fc.integer(), () => {
        expect(assignedWorkQuery()).toBe(assignedWorkQuery());
        expect(deliveryQuery()).toBe(deliveryQuery());
        expect(assignedWorkQuery()).toContain('sprintSentinelAssigned');
        expect(deliveryQuery()).toContain('sprintSentinelDelivery');
      }),
      RUNS,
    );
  });

  it('counts assigned edges and keeps at most 8 titles', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ minLength: 1, maxLength: 12 }), { maxLength: 20 }), (titles) => {
        const json = { data: { atlassianUserAssignedJiraWorkItems: { edges: titles.map((title) => ({ node: { title } })) } } };
        const got = readAssignedWork(json);
        expect(got.assignedCount).toBe(titles.length);
        expect(got.titles).toEqual(titles.slice(0, 8));
      }),
      RUNS,
    );
  });

  it('throws when GraphQL returns errors and no data', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), (message) => {
        expect(() => readAssignedWork({ errors: [{ message }] })).toThrow(message);
        expect(() => readDelivery({ errors: [{ message }] })).toThrow(message);
      }),
      RUNS,
    );
  });

  it('counts pull requests and deployments independently', () => {
    fc.assert(
      fc.property(fc.nat({ max: 10 }), fc.nat({ max: 5 }), (prs, deps) => {
        const json = {
          data: {
            pullRequests: { edges: Array.from({ length: prs }, () => ({ node: { id: 'p' } })) },
            deployments: { edges: Array.from({ length: deps }, () => ({ node: { id: 'd' } })) },
          },
        };
        expect(readDelivery(json)).toEqual({ pullRequests: prs, deployments: deps });
      }),
      RUNS,
    );
  });

  it('treats missing data as empty counts', () => {
    fc.assert(
      fc.property(fc.constantFrom({}, { data: {} }, { data: null }), (json) => {
        expect(readAssignedWork(json)).toEqual({ assignedCount: 0, titles: [] });
        expect(readDelivery(json)).toEqual({ pullRequests: 0, deployments: 0 });
      }),
      RUNS,
    );
  });
});
