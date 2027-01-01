import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { adfDoc } from '../../src/sentinel/lib/adf.js';

const RUNS = { numRuns: 200 };

describe('src/sentinel/lib/adf.js', () => {
  it('always returns an ADF doc of version 1', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.constant(null), fc.constant(undefined), fc.integer()), (value) => {
        const doc = adfDoc(value);
        expect(doc.type).toBe('doc');
        expect(doc.version).toBe(1);
        expect(Array.isArray(doc.content)).toBe(true);
        expect(doc.content.length).toBeGreaterThan(0);
      }),
      RUNS,
    );
  });

  it('emits one empty paragraph for blank input', () => {
    fc.assert(
      fc.property(fc.constantFrom('', '   ', '\n\n', null, undefined), (value) => {
        const doc = adfDoc(value);
        expect(doc.content).toHaveLength(1);
        expect(doc.content[0].content[0].text).toBe('');
      }),
      RUNS,
    );
  });

  it('splits paragraphs on blank lines and trims each block', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 ]{0,39}$/), { minLength: 1, maxLength: 6 }),
        (parts) => {
          const doc = adfDoc(parts.map((part) => `  ${part}  `).join('\n\n'));
          expect(doc.content.map((block: { content: { text: string }[] }) => block.content[0].text)).toEqual(
            parts.map((part) => part.trim()),
          );
        },
      ),
      RUNS,
    );
  });

  it('caps each paragraph at 2000 characters', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 2001, maxLength: 2500 }), (text) => {
        const doc = adfDoc(text.replace(/\n/g, 'x'));
        for (const block of doc.content) {
          expect(block.content[0].text.length).toBeLessThanOrEqual(2000);
        }
      }),
      RUNS,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(adfDoc(text)).toEqual(adfDoc(text));
      }),
      RUNS,
    );
  });
});
