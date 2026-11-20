import readline from 'node:readline';
import { handleMessage, type JsonRpc } from './protocol';

/**
 * Line-delimited JSON-RPC on stdio. The process stays up so Cursor, Claude Code,
 * and other MCP clients can list tools and call them. Offline calls score the
 * PAY fixture train; this process does not talk to an Atlassian tenant.
 */
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  void handleLine(trimmed);
});

async function handleLine(line: string): Promise<void> {
  let message: JsonRpc;
  try {
    message = JSON.parse(line) as JsonRpc;
  } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } })}\n`);
    return;
  }
  const response = await handleMessage(message);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
}
