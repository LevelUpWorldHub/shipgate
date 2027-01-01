import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  issueAri,
  normalizeIssueKey,
  normalizeProjectKey,
  projectKeyFromIssueKey,
  requireProjectKey,
  userAri,
} from '../../src/sentinel/lib/ids.js';

const RUNS = { numRuns: 200 };
const project = fc
  .tuple(fc.constantFrom('A', 'P', 'S'), fc.stringMatching(/^[A-Z0-9_]{1,10}$/))
  .map(([head, tail]) => `${head}${tail}`.slice(0, 20));
const issue = fc.tuple(project, fc.integer({ min: 0, max: 999999 })).map(([key, n]) => `${key}-${n}`);

describe('src/sentinel/lib/ids.js', () => {
  it('normalizes project keys idempotently and rejects values outside the key grammar', () => {
    fc.assert(
      fc.property(project, fc.string(), (key, junk) => {
        expect(normalizeProjectKey(key)).toBe(key);
        expect(normalizeProjectKey(` ${key.toLowerCase()} `)).toBe(key);
        expect(normalizeProjectKey(normalizeProjectKey(key))).toBe(key);
        if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(junk.trim().toUpperCase())) {
          expect(normalizeProjectKey(junk)).toBeNull();
        }
      }),
      RUNS,
    );
  });

  it('requireProjectKey throws exactly when normalizeProjectKey returns null', () => {
    fc.assert(
      fc.property(fc.oneof(project, fc.string(), fc.constant(''), fc.constant(null)), (value) => {
        const normalized = normalizeProjectKey(value);
        if (normalized) expect(requireProjectKey(value)).toBe(normalized);
        else expect(() => requireProjectKey(value)).toThrow(/project key/i);
      }),
      RUNS,
    );
  });

  it('normalizes issue keys and recovers the project prefix', () => {
    fc.assert(
      fc.property(issue, (key) => {
        expect(normalizeIssueKey(key.toLowerCase())).toBe(key);
        expect(projectKeyFromIssueKey(key)).toBe(key.split('-')[0]);
        expect(normalizeIssueKey(normalizeIssueKey(key))).toBe(key);
      }),
      RUNS,
    );
  });

  it('builds a user ARI unless the value is already an ARI', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), (accountId) => {
        const ari = userAri(accountId);
        if (accountId.startsWith('ari:')) expect(ari).toBe(accountId);
        else expect(ari).toBe(`ari:cloud:identity::user/${accountId}`);
        expect(userAri(ari)).toBe(ari);
      }),
      RUNS,
    );
  });

  it('returns null from issueAri when either part is missing and otherwise embeds both parts', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.integer({ min: 1, max: 10_000_000 }), (cloudId, issueId) => {
        expect(issueAri('', String(issueId))).toBeNull();
        expect(issueAri(cloudId, '')).toBeNull();
        expect(issueAri(cloudId, String(issueId))).toBe(`ari:cloud:jira:${cloudId}:issue/${issueId}`);
      }),
      RUNS,
    );
  });
});
