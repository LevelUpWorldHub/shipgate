import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildDigestDocument } from '../../src/sentinel/lib/documents.js';

const RUNS = { numRuns: 120 };

describe('src/sentinel/lib/documents.js', () => {
  it('requires a page URL', () => {
    fc.assert(
      fc.property(fc.string(), (readerAccountId) => {
        expect(() => buildDigestDocument({ id: '1', title: 't', text: 'x', url: '', now: '2020-01-01T00:00:00Z', sequence: 1, readerAccountId })).toThrow(/URL/);
      }),
      RUNS,
    );
  });

  it('requires a non-empty reader account', () => {
    fc.assert(
      fc.property(fc.constantFrom('', '   ', null, undefined), (readerAccountId) => {
        expect(() =>
          buildDigestDocument({
            id: '1',
            title: 't',
            text: 'x',
            url: 'https://example.atlassian.net/wiki/x',
            now: '2020-01-01T00:00:00Z',
            sequence: 1,
            readerAccountId,
          }),
        ).toThrow(/admin account/);
      }),
      RUNS,
    );
  });

  it('restricts readers to the trimmed admin account', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }).filter((id) => Boolean(id.trim())), (readerAccountId) => {
        const doc = buildDigestDocument({
          id: 'doc-1',
          title: 'Digest',
          text: 'hello',
          url: 'https://example.atlassian.net/wiki/x',
          now: '2020-01-01T00:00:00Z',
          sequence: 7,
          readerAccountId,
        });
        expect(doc.permissions[0].accessControls[0].principals).toEqual([
          { type: 'USER', atlassianAccountId: readerAccountId.trim() },
        ]);
      }),
      RUNS,
    );
  });

  it('caps document text at 20000 characters and keeps schema fields', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 100 }), fc.integer({ min: 1, max: 99 }), (text, sequence) => {
        const long = `${text}${'x'.repeat(20050)}`;
        const doc = buildDigestDocument({
          id: 'doc-1',
          title: 'Digest',
          text: long,
          url: 'https://example.atlassian.net/wiki/x',
          now: '2020-01-01T00:00:00Z',
          sequence,
          readerAccountId: 'admin',
        });
        expect(doc.schemaVersion).toBe('1.0');
        expect(doc.updateSequenceNumber).toBe(sequence);
        expect(doc['atlassian:document'].content.text.length).toBeLessThanOrEqual(20000);
      }),
      RUNS,
    );
  });

  it('is deterministic for the same inputs', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const input = {
          id: 'doc-1',
          title: 'Digest',
          text,
          url: 'https://example.atlassian.net/wiki/x',
          now: '2020-01-01T00:00:00Z',
          sequence: 3,
          readerAccountId: 'admin',
        };
        expect(buildDigestDocument(input)).toEqual(buildDigestDocument(input));
      }),
      RUNS,
    );
  });
});
