import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { handleMessage, MCP_TOOLS } from '../../src/mcp/protocol';

const RUNS = { numRuns: 80 };

describe('src/mcp/protocol.ts', () => {
  it('returns -32600 when method is missing', () => {
    fc.assert(
      fc.asyncProperty(fc.oneof(fc.integer(), fc.string(), fc.constant(null)), async (id) => {
        const reply = await handleMessage({ jsonrpc: '2.0', id });
        expect(reply?.jsonrpc).toBe('2.0');
        expect(reply?.id).toBe(id);
        expect(reply?.error?.code).toBe(-32600);
      }),
      RUNS,
    );
  });

  it('initialize always reports the ShipGate server identity', () => {
    fc.assert(
      fc.asyncProperty(fc.oneof(fc.integer(), fc.string()), async (id) => {
        const reply = await handleMessage({ jsonrpc: '2.0', id, method: 'initialize' });
        expect(reply?.result).toMatchObject({
          protocolVersion: '2025-06-18',
          serverInfo: { name: 'shipgate', version: '1.0.0' },
        });
      }),
      RUNS,
    );
  });

  it('treats initialized notifications as no-ops', () => {
    fc.assert(
      fc.asyncProperty(fc.constantFrom('notifications/initialized', 'initialized'), async (method) => {
        expect(await handleMessage({ jsonrpc: '2.0', method })).toBeNull();
      }),
      RUNS,
    );
  });

  it('lists exactly the declared MCP tools', () => {
    fc.assert(
      fc.asyncProperty(fc.integer(), async (id) => {
        const reply = await handleMessage({ jsonrpc: '2.0', id, method: 'tools/list' });
        const names = ((reply?.result as { tools: { name: string }[] }).tools).map((tool) => tool.name);
        expect(names).toEqual(MCP_TOOLS.map((tool) => tool.key));
      }),
      RUNS,
    );
  });

  it('rejects unknown methods and unknown tools', async () => {
    const reserved = new Set([
      'initialize',
      'notifications/initialized',
      'initialized',
      'tools/list',
      'tools/call',
      ...MCP_TOOLS.map((tool) => tool.key),
    ]);
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constantFrom('toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__'),
          fc.string({ minLength: 1, maxLength: 24 }).filter((name) => !reserved.has(name)),
        ),
        fc.integer(),
        async (name, id) => {
          if (!reserved.has(name)) {
            const unknownMethod = await handleMessage({ jsonrpc: '2.0', id, method: name });
            expect(unknownMethod?.error?.code).toBe(-32601);
          }
          const unknownTool = await handleMessage({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name, arguments: {} },
          });
          expect(unknownTool?.error?.code).toBe(-32602);
        },
      ),
      RUNS,
    );
  });
});
