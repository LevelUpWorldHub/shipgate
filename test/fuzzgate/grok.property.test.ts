import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseModelJson } from '../../src/sentinel/lib/grok.js';

const RUNS = { numRuns: 120 };

describe('src/sentinel/lib/grok.js', () => {
  it('round-trips JSON objects', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.stringMatching(/^[A-Za-z]{1,8}$/), fc.oneof(fc.integer(), fc.string(), fc.boolean())), (value) => {
        expect(parseModelJson(JSON.stringify(value))).toEqual(value);
      }),
      RUNS,
    );
  });

  it('extracts a JSON object from surrounding prose or fences', () => {
    fc.assert(
      fc.property(fc.integer(), (n) => {
        expect(parseModelJson('```json\n{"n":' + n + '}\n```')).toEqual({ n });
        expect(parseModelJson('prefix {"n":' + n + '} suffix')).toEqual({ n });
      }),
      RUNS,
    );
  });

  it('throws when no object is present', () => {
    fc.assert(
      fc.property(fc.constantFrom('', 'no json here', '[]', 'null'), (text) => {
        expect(() => parseModelJson(text)).toThrow();
      }),
      RUNS,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(fc.integer(), fc.string({ maxLength: 12 }), (n, label) => {
        const text = JSON.stringify({ n, label });
        expect(parseModelJson(text)).toEqual(parseModelJson(text));
      }),
      RUNS,
    );
  });

  it('does not invent keys that were not in the object', () => {
    fc.assert(
      fc.property(fc.constantFrom('a', 'b', 'c'), fc.integer(), (key, n) => {
        const parsed = parseModelJson(`{"${key}":${n}}`);
        expect(Object.keys(parsed)).toEqual([key]);
      }),
      RUNS,
    );
  });
});
