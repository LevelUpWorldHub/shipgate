import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { escapeHtml, plural, redactSecrets, truncate } from '../../src/sentinel/lib/text.js';

const RUNS = { numRuns: 200 };

describe('src/sentinel/lib/text.js', () => {
  it('escapeHtml removes raw <, >, and double quotes', () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const escaped = escapeHtml(value);
        expect(escaped.includes('<')).toBe(false);
        expect(escaped.includes('>')).toBe(false);
        expect(escaped.includes('"')).toBe(false);
      }),
      RUNS,
    );
  });

  it('escapeHtml is idempotent on already escaped markup-free text', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9 .,]*$/), (value) => {
        expect(escapeHtml(value)).toBe(value);
        expect(escapeHtml(escapeHtml(value))).toBe(escapeHtml(value));
      }),
      RUNS,
    );
  });

  it('truncate never exceeds max for max >= 1 and is identity for short collapsed text', () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: 80 }), (value, max) => {
        const collapsed = String(value ?? '').replace(/\s+/g, ' ').trim();
        const out = truncate(value, max);
        expect(out.length).toBeLessThanOrEqual(max);
        if (collapsed.length <= max) expect(out).toBe(collapsed);
        else expect(out.endsWith('…')).toBe(true);
      }),
      RUNS,
    );
  });

  it('redactSecrets removes every secret longer than 3 characters and caps length at 500', () => {
    fc.assert(
      fc.property(fc.string(), fc.string({ minLength: 4, maxLength: 20 }), (value, secret) => {
        const text = `${value}${secret}${value}`;
        const redacted = redactSecrets(text, [secret]);
        expect(redacted.includes(secret)).toBe(false);
        expect(redacted.length).toBeLessThanOrEqual(500);
      }),
      RUNS,
    );
  });

  it('plural uses the singular noun only for count 1', () => {
    fc.assert(
      fc.property(fc.integer({ min: -20, max: 20 }), fc.constantFrom('issue', 'risk', 'day'), (count, noun) => {
        const out = plural(count, noun);
        expect(out.startsWith(`${count} ${noun}`)).toBe(true);
        if (count === 1) expect(out).toBe(`1 ${noun}`);
        else expect(out).toBe(`${count} ${noun}s`);
      }),
      RUNS,
    );
  });
});
