import type { ActionResult, BoardIssue } from '../../../../src/domain/types';

const STARTERS: { label: string; action: string }[] = [
  { label: 'Is this safe to ship?', action: 'evaluate-release-readiness' },
  { label: 'Trace the blast radius', action: 'trace-blast-radius' },
  { label: 'Draft the rollback checklist', action: 'draft-rollback-checklist' },
  { label: 'Check runbook drift', action: 'check-runbook-drift' },
];

export interface TraceItem {
  id: string;
  action: string;
  issueKey: string;
  result: ActionResult;
}

export function AgentConsole({
  issues,
  selectedKey,
  onSelect,
  onRun,
  trace,
  pending,
}: {
  issues: BoardIssue[];
  selectedKey: string;
  onSelect: (issueKey: string) => void;
  onRun: (action: string) => void;
  trace: TraceItem[];
  pending: boolean;
}) {
  const latest = trace[0];
  return (
    <section className="agent product" data-testid="agent-console">
      <header>
        <p className="eyebrow">Rovo agent</p>
        <h1>ShipGate</h1>
        <p className="meta">The agent calls the same GET actions other Rovo agents can invoke. It does not invent a verdict.</p>
      </header>
      <label>
        Issue
        <select value={selectedKey} onChange={(event) => onSelect(event.target.value)} style={{ marginLeft: 8 }}>
          {issues.map((issue) => (
            <option key={issue.issueKey} value={issue.issueKey}>{issue.issueKey} · {issue.summary}</option>
          ))}
        </select>
      </label>
      <div className="starters">
        {STARTERS.map((starter) => (
          <button key={starter.action} type="button" className="btn" disabled={pending} onClick={() => onRun(starter.action)}>
            {starter.label}
          </button>
        ))}
      </div>
      {pending ? <div className="skeleton" /> : null}
      {latest ? (
        <>
          <p className="narrative">{latest.result.summary}</p>
          <pre className="json">{JSON.stringify(latest.result, null, 2)}</pre>
        </>
      ) : (
        <p>Choose a prompt. The response is the tool result, written out, plus the JSON the agent receives.</p>
      )}
    </section>
  );
}
