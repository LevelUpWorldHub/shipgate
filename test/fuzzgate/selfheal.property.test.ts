import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isRetryable } from '../../src/sentinel/lib/selfheal.js';

const RUNS = { numRuns: 200 };

describe('src/sentinel/lib/selfheal.js', () => {
  it('never retries a missing error or an explicit retryable:false', () => {
    fc.assert(
      fc.property(fc.integer({ min: 400, max: 599 }), (status) => {
        expect(isRetryable(null)).toBe(false);
        expect(isRetryable(undefined)).toBe(false);
        expect(isRetryable({ retryable: false, status })).toBe(false);
      }),
      RUNS,
    );
  });

  it('retries timeouts and explicit retryable:true', () => {
    fc.assert(
      fc.property(fc.integer({ min: 400, max: 499 }), (status) => {
        expect(isRetryable({ code: 'TIMEOUT', status })).toBe(true);
        expect(isRetryable({ retryable: true, status })).toBe(true);
      }),
      RUNS,
    );
  });

  it('retries 429 and 5xx, and does not retry other 4xx', () => {
    fc.assert(
      fc.property(fc.integer({ min: 400, max: 499 }), fc.integer({ min: 500, max: 599 }), (client, server) => {
        expect(isRetryable({ status: 429 })).toBe(true);
        expect(isRetryable({ status: server })).toBe(true);
        if (client !== 429) expect(isRetryable({ status: client })).toBe(false);
      }),
      RUNS,
    );
  });

  it('retries errors with no status', () => {
    fc.assert(
      fc.property(fc.string(), (message) => {
        expect(isRetryable({ message })).toBe(true);
      }),
      RUNS,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(fc.anything(), (error) => {
        expect(isRetryable(error)).toBe(isRetryable(error));
      }),
      RUNS,
    );
  });
});
