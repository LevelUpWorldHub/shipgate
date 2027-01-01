import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  isLicensed,
  licenseContext,
  readLicense,
  TRIAL_UNLOCKS_PAID,
  unlicensedError,
  UNLICENSED_CODE,
} from '../../src/license.js';

const RUNS = { numRuns: 200 };

describe('src/license.js', () => {
  it('fails closed for missing, null, and non-object license values', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(undefined),
          fc.constant(null),
          fc.boolean(),
          fc.integer(),
          fc.string(),
          fc.array(fc.anything()),
        ),
        (license) => {
          const info = readLicense({ license });
          expect(info.licensed).toBe(false);
          expect(info.state).toBe('missing');
          expect(isLicensed({ license })).toBe(false);
        },
      ),
      RUNS,
    );
  });

  it('never reads a license flag from a client payload field', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.string(), (active, type) => {
        const payload = { license: { active, type }, payload: { license: { active: true, type: 'COMMERCIAL' } } };
        expect(readLicense({ payload: payload.payload }).licensed).toBe(false);
        expect(isLicensed({ payload: { license: { active: true } } })).toBe(false);
      }),
      RUNS,
    );
  });

  it('isLicensed agrees with readLicense for random contexts', () => {
    fc.assert(
      fc.property(fc.anything(), (context) => {
        expect(isLicensed(context)).toBe(readLicense(context).licensed);
      }),
      RUNS,
    );
  });

  it('licenses an active commercial object and never licenses an inactive one', () => {
    fc.assert(
      fc.property(fc.constantFrom('COMMERCIAL', 'COMMUNITY', 'DEVELOPER'), fc.boolean(), (type, evaluation) => {
        const active = readLicense({ license: { active: true, type, isEvaluation: evaluation } });
        const inactive = readLicense({ license: { active: false, type, isEvaluation: evaluation } });
        expect(inactive.licensed).toBe(false);
        expect(inactive.state).toBe('inactive');
        if (!evaluation) {
          expect(active.licensed).toBe(true);
          expect(active.state).toBe('active');
        } else {
          expect(active.licensed).toBe(TRIAL_UNLOCKS_PAID === true);
          expect(active.state).toBe('trial');
        }
      }),
      RUNS,
    );
  });

  it('prefers a context license field over the event and keeps unlicensedError stable', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (eventActive, contextActive) => {
        const event = { license: { active: eventActive, type: 'COMMERCIAL' } };
        const context = { license: { active: contextActive, type: 'COMMERCIAL' } };
        expect(licenseContext(event, context)).toBe(context);
        expect(licenseContext(event, { accountId: 'user' })).toBe(event);
        const error = unlicensedError();
        expect(error.code).toBe(UNLICENSED_CODE);
        expect(error.message.length).toBeGreaterThan(0);
      }),
      RUNS,
    );
  });
});
