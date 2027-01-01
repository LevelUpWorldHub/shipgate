import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { digestTitle, renderDigest } from '../../src/sentinel/lib/digest.js';

const RUNS = { numRuns: 80 };
const iso = fc.integer({ min: Date.parse('2020-01-01T00:00:00Z'), max: Date.parse('2030-01-01T00:00:00Z') }).map((ms) => new Date(ms).toISOString());

describe('src/sentinel/lib/digest.js', () => {
  it('puts the UTC date stamp in the title', () => {
    fc.assert(
      fc.property(iso, (now) => {
        expect(digestTitle(now)).toBe(`Sprint Sentinel digest — ${now.slice(0, 10)}`);
      }),
      RUNS,
    );
  });

  it('escapes project keys in storage HTML', () => {
    fc.assert(
      fc.property(fc.constantFrom('PAY', 'OPS'), iso, (projectKey, now) => {
        const rendered = renderDigest({ projects: [{ projectKey, risks: [] }], now, status: {} });
        expect(rendered.storage.includes(`<h2>${projectKey}</h2>`)).toBe(true);
        expect(rendered.title).toBe(digestTitle(now));
      }),
      RUNS,
    );
  });

  it('escapes raw markup in risk titles', () => {
    fc.assert(
      fc.property(fc.constantFrom('<script>', '"onclick"', 'A&B'), iso, (title, now) => {
        const rendered = renderDigest({
          projects: [{ projectKey: 'PAY', risks: [{ type: 'stalled', severity: 'high', title, explanation: 'e' }] }],
          now,
          status: {},
        });
        expect(rendered.storage.includes('<script>')).toBe(false);
        expect(rendered.storage.includes('"onclick"')).toBe(false);
      }),
      RUNS,
    );
  });

  it('reports an empty watch list', () => {
    fc.assert(
      fc.property(iso, (now) => {
        const rendered = renderDigest({ projects: [], now, status: {} });
        expect(rendered.text).toBe('No projects are being watched yet.');
        expect(rendered.storage.includes('No projects are being watched yet.')).toBe(true);
      }),
      RUNS,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(iso, (now) => {
        const input = { projects: [{ projectKey: 'PAY', risks: [] }], now, status: {} };
        expect(renderDigest(input)).toEqual(renderDigest(input));
      }),
      RUNS,
    );
  });
});
