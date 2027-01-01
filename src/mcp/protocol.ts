import { checkRunbookDrift, draftRollbackChecklist, evaluateReleaseReadiness, traceBlastRadius } from '../actions';
import { localOfflineLicenseContext } from '../license.js';

export interface JsonRpc {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS = [
  {
    key: 'evaluate-release-readiness',
    description:
      'Score a Jira issue for release readiness. Returns GO, CONDITIONAL, or NO_GO with the points deducted and the hard rules that fired. Never invents a verdict.',
    inputSchema: {
      type: 'object',
      properties: {
        issueKey: { type: 'string', description: 'Jira issue key, for example PAY-214.' },
        releaseVersion: { type: 'string', description: 'Optional fix version. The issue fixVersion is used when omitted.' },
        fixture: { type: 'boolean', description: 'Set true to score the offline PAY demo train.' },
      },
      required: ['issueKey'],
    },
  },
  {
    key: 'trace-blast-radius',
    description:
      'Walk downstream services that depend on the services changed by an issue. Depth is a hop count, default 1, maximum 4.',
    inputSchema: {
      type: 'object',
      properties: {
        issueKey: { type: 'string', description: 'Jira issue key.' },
        maxDepth: { type: 'integer', description: 'Hop depth from 0 to 4. Default 1.' },
        fixture: { type: 'boolean', description: 'Set true to use the offline PAY demo train.' },
      },
      required: ['issueKey'],
    },
  },
  {
    key: 'draft-rollback-checklist',
    description:
      'Draft an ordered rollback checklist from the last good production deploy, the runbook, and downstream owners. It does not execute the rollback.',
    inputSchema: {
      type: 'object',
      properties: {
        issueKey: { type: 'string', description: 'Jira issue key.' },
        fixture: { type: 'boolean', description: 'Set true to use the offline PAY demo train.' },
      },
      required: ['issueKey'],
    },
  },
  {
    key: 'check-runbook-drift',
    description:
      'Compare the linked Confluence runbook with the release version, age, required sections, and downstream service scope.',
    inputSchema: {
      type: 'object',
      properties: {
        issueKey: { type: 'string', description: 'Jira issue key.' },
        runbookPageId: { type: 'string', description: 'Optional Confluence page id to prefer.' },
        fixture: { type: 'boolean', description: 'Set true to use the offline PAY demo train.' },
      },
      required: ['issueKey'],
    },
  },
] as const;

const HANDLERS = {
  'evaluate-release-readiness': evaluateReleaseReadiness,
  'trace-blast-radius': traceBlastRadius,
  'draft-rollback-checklist': draftRollbackChecklist,
  'check-runbook-drift': checkRunbookDrift,
} as const;

export async function handleMessage(message: JsonRpc): Promise<JsonRpc | null> {
  if (!message.method) {
    return rpcError(message.id ?? null, -32600, 'Missing method.');
  }
  if (message.method === 'initialize') {
    return rpcResult(message.id ?? null, {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'shipgate', version: '1.0.0' },
    });
  }
  if (message.method === 'notifications/initialized' || message.method === 'initialized') {
    return null;
  }
  if (message.method === 'tools/list') {
    return rpcResult(message.id ?? null, {
      tools: MCP_TOOLS.map((tool) => ({
        name: tool.key,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    });
  }
  if (message.method === 'tools/call') {
    const name = typeof message.params?.name === 'string' ? message.params.name : '';
    const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
    const handler = HANDLERS[name as keyof typeof HANDLERS];
    if (!handler) return rpcError(message.id ?? null, -32602, `Unknown tool ${name}.`);
    const payload = { ...args, fixture: args.fixture !== false };
    const localContext = localOfflineLicenseContext();
    const result = localContext ? await handler(payload, localContext) : await handler(payload);
    return rpcResult(message.id ?? null, {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      isError: result.ok === false,
    });
  }
  if (message.id === undefined) return null;
  return rpcError(message.id, -32601, `Unsupported method ${message.method}.`);
}

function rpcResult(id: number | string | null, result: unknown): JsonRpc {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id: number | string | null, code: number, message: string): JsonRpc {
  return { jsonrpc: '2.0', id, error: { code, message } };
}
