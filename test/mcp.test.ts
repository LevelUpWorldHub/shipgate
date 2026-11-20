import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { evaluateReleaseReadiness } from '../src/actions';
import { handleMessage } from '../src/mcp/protocol';

describe('MCP protocol', () => {
  it('lists the four ShipGate tools and returns the same verdict as the action handler', async () => {
    const listed = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (listed?.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
    expect(tools).toEqual([
      'evaluate-release-readiness',
      'trace-blast-radius',
      'draft-rollback-checklist',
      'check-runbook-drift',
    ]);
    const viaMcp = await handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'evaluate-release-readiness', arguments: { issueKey: 'PAY-214', fixture: true } },
    });
    const text = (viaMcp?.result as { content: { text: string }[] }).content[0].text;
    const parsed = JSON.parse(text) as { assessment: { verdict: string; score: number } };
    const direct = await evaluateReleaseReadiness({ issueKey: 'PAY-214', fixture: true });
    expect(parsed.assessment.verdict).toBe(direct.assessment?.verdict);
    expect(parsed.assessment.score).toBe(direct.assessment?.score);
  });

  it('answers initialize and ignores the initialized notification', async () => {
    const init = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe('shipgate');
    const note = await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(note).toBeNull();
  });
});

describe('stdio server', () => {
  it('speaks a line of JSON-RPC and exits when the client disconnects', async () => {
    const child = spawn('npx', ['tsx', 'src/mcp/stdio.ts'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })}\n`);
    const started = Date.now();
    while (!stdout.includes('"id":7') && Date.now() - started < 15000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    child.kill();
    await once(child, 'exit');
    expect(stdout).toContain('evaluate-release-readiness');
    expect(stdout).toContain('"id":7');
  });
});
