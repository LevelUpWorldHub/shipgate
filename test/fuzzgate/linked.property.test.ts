import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isCrossProjectLink } from '../../src/sentinel/lib/linked.js';

const RUNS = { numRuns: 150 };

describe('src/sentinel/lib/linked.js', () => {
  it('treats same-project keys as local', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9999 }), (n) => {
        expect(isCrossProjectLink(`PAY-${n}`, 'PAY')).toBe(false);
        expect(isCrossProjectLink({ key: `PAY-${n}` }, 'PAY')).toBe(false);
      }),
      RUNS,
    );
  });

  it('treats other-project keys as cross-project', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9999 }), (n) => {
        expect(isCrossProjectLink(`OPS-${n}`, 'PAY')).toBe(true);
      }),
      RUNS,
    );
  });

  it('never treats a restricted blocker as cross-project', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9999 }), (n) => {
        expect(isCrossProjectLink({ key: `OPS-${n}`, restricted: true }, 'PAY')).toBe(false);
      }),
      RUNS,
    );
  });

  it('honors an explicit crossProject flag', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9999 }), (n) => {
        expect(isCrossProjectLink({ key: `PAY-${n}`, crossProject: true }, 'PAY')).toBe(true);
      }),
      RUNS,
    );
  });

  it('treats invalid keys as cross-project', () => {
    fc.assert(
      fc.property(fc.constantFrom('nope', 'pay-1', '', '123'), (key) => {
        expect(isCrossProjectLink(key, 'PAY')).toBe(true);
      }),
      RUNS,
    );
  });
});
