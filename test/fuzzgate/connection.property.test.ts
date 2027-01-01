import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readConnectionEvent } from '../../src/sentinel/lib/connection.js';

const RUNS = { numRuns: 150 };

describe('src/sentinel/lib/connection.js', () => {
  it('reads action fields from event.body when body carries action or connectionId', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), fc.string({ minLength: 1 }), (action, connectionId) => {
        const event = { body: { action, connectionId, name: 'n', configProperties: { a: 1 } }, action: 'ignored' };
        expect(readConnectionEvent(event)).toEqual({
          action: action || null,
          name: 'n',
          connectionId: connectionId || null,
          configProperties: { a: 1 },
        });
      }),
      RUNS,
    );
  });

  it('falls back to the event itself when body is missing', () => {
    fc.assert(
      fc.property(fc.string(), (action) => {
        expect(readConnectionEvent({ action }).action).toBe(action || null);
      }),
      RUNS,
    );
  });

  it('defaults missing fields without throwing', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(null), fc.constant(undefined), fc.constant({}), fc.string()), (event) => {
        const got = readConnectionEvent(event);
        expect(got).toEqual({
          action: got.action,
          name: got.name,
          connectionId: got.connectionId,
          configProperties: got.configProperties,
        });
        expect(typeof got.name).toBe('string');
        expect(got.configProperties).toBeTypeOf('object');
      }),
      RUNS,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(fc.anything(), (event) => {
        expect(readConnectionEvent(event)).toEqual(readConnectionEvent(event));
      }),
      RUNS,
    );
  });

  it('does not invent a connection id', () => {
    fc.assert(
      fc.property(fc.record({ name: fc.string() }), (event) => {
        expect(readConnectionEvent(event).connectionId).toBeNull();
        expect(readConnectionEvent(event).action).toBeNull();
      }),
      RUNS,
    );
  });
});
