import type { TraceItem } from './AgentConsole';

export function McpTrace({
  trace,
  onRunAll,
  pending,
}: {
  trace: TraceItem[];
  onRunAll: () => void;
  pending: boolean;
}) {
  return (
    <section className="trace product" data-testid="mcp-trace">
      <header className="product-head">
        <div>
          <p className="eyebrow">Atlassian MCP</p>
          <h1>ShipGate tools</h1>
          <p className="meta">
            The Forge rovo:mcp module exposes these four action keys. This trace is the same JSON-RPC shape a third-party client sends to the local stdio server.
          </p>
        </div>
        <button type="button" className="btn primary" disabled={pending} onClick={onRunAll}>
          Run all four on the selected issue
        </button>
      </header>
      {trace.length === 0 ? <p>No tool calls yet.</p> : null}
      {trace.map((item) => (
        <article key={item.id} className="trace-item">
          <h2>{item.action}</h2>
          <pre className="json">{JSON.stringify({
            jsonrpc: '2.0',
            id: item.id,
            method: 'tools/call',
            params: { name: item.action, arguments: { issueKey: item.issueKey, fixture: item.result.dataSource === 'fixture' } },
          }, null, 2)}</pre>
          <pre className="json">{JSON.stringify({ jsonrpc: '2.0', id: item.id, result: { content: [{ type: 'text', text: item.result.summary }] } }, null, 2)}</pre>
        </article>
      ))}
    </section>
  );
}
