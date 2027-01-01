import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { dateStamp, daysBetween, parseTime, shouldRescan, sprintElapsed } from '../../src/sentinel/lib/time.js';

const RUNS = { numRuns: 200 };
const iso = fc
  .integer({ min: Date.parse('2000-01-01T00:00:00Z'), max: Date.parse('2035-01-01T00:00:00Z') })
  .map((ms) => new Date(ms).toISOString());

describe('src/sentinel/lib/time.js', () => {
  it('parseTime round-trips ISO timestamps and returns null for non-dates', () => {
    fc.assert(
      fc.property(iso, fc.constantFrom('nope', '', 'not-a-date'), (stamp, junk) => {
        expect(parseTime(stamp)).toBe(Date.parse(stamp));
        expect(parseTime(junk)).toBeNull();
      }),
      RUNS,
    );
  });

  it('daysBetween is antisymmetric for valid timestamps', () => {
    fc.assert(
      fc.property(iso, iso, (later, earlier) => {
        expect(daysBetween(later, earlier)).toBeCloseTo(-daysBetween(earlier, later), 10);
        expect(daysBetween(later, later)).toBe(0);
      }),
      RUNS,
    );
  });

  it('sprintElapsed stays inside [0, 1] and is 0 before start and 1 after end', () => {
    fc.assert(
      fc.property(iso, iso, iso, (a, b, now) => {
        const start = a < b ? a : b;
        const end = a < b ? b : a;
        fc.pre(Date.parse(end) > Date.parse(start));
        const sprint = { startDate: start, endDate: end };
        const elapsed = sprintElapsed(sprint, now);
        expect(elapsed).toBeGreaterThanOrEqual(0);
        expect(elapsed).toBeLessThanOrEqual(1);
        expect(sprintElapsed(sprint, start)).toBe(0);
        expect(sprintElapsed(sprint, end)).toBe(1);
      }),
      RUNS,
    );
  });

  it('shouldRescan is true with no last scan and monotonic in the wait interval', () => {
    fc.assert(
      fc.property(iso, iso, fc.integer({ min: 0, max: 86_400_000 }), (last, now, interval) => {
        expect(shouldRescan(null, now, interval)).toBe(true);
        const first = shouldRescan(last, now, interval);
        const later = shouldRescan(last, now, Math.max(0, interval - 1));
        if (first) expect(later).toBe(true);
      }),
      RUNS,
    );
  });

  it('dateStamp is a UTC calendar day for valid ISO input', () => {
    fc.assert(
      fc.property(iso, (stamp) => {
        expect(dateStamp(stamp)).toBe(stamp.slice(0, 10));
        expect(dateStamp(stamp)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }),
      RUNS,
    );
  });
});
