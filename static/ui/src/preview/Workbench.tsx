import { useMemo, useRef, useState } from 'react';
import { runNamedAction } from '../../../../src/app/service';
import type { Assessment, ProjectBoard } from '../../../../src/domain/types';
import { AS_OF } from '../../../../src/fixtures/world';
import { createFixtureClient } from '../../../../src/fixtures/client';
import { AgentConsole, type TraceItem } from '../components/AgentConsole';
import { CommandBoard } from '../components/CommandBoard';
import { IssuePanel } from '../components/IssuePanel';
import { McpTrace } from '../components/McpTrace';

type Surface = 'panel' | 'board' | 'agent' | 'mcp';

export function Workbench({ board, assessments }: { board: ProjectBoard; assessments: Assessment[] }) {
  const [surface, setSurface] = useState<Surface>('board');
  const [selected, setSelected] = useState(board.featuredIssueKey ?? board.issues[0]?.issueKey ?? '');
  const [depth, setDepth] = useState(1);
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [pending, setPending] = useState(false);
  const traceSeq = useRef(0);
  const client = useMemo(() => createFixtureClient(), []);
  const assessment = assessments.find((item) => item.issueKey === selected) ?? assessments[0];

  async function run(action: string) {
    if (!selected) return;
    setPending(true);
    const result = await runNamedAction(client, action, selected, {
      nowIso: AS_OF,
      cloudId: 'fixture-cloud',
      maxDepth: depth,
    });
    traceSeq.current += 1;
    setTrace((current) => [{ id: `${action}-${traceSeq.current}`, action, issueKey: selected, result }, ...current].slice(0, 12));
    setPending(false);
  }

  async function runAll() {
    for (const action of [
      'evaluate-release-readiness',
      'trace-blast-radius',
      'draft-rollback-checklist',
      'check-runbook-drift',
    ]) {
      await run(action);
    }
  }

  return (
    <div className="workbench">
      <header className="wb-bar">
        <div>
          <p className="eyebrow">Local workbench</p>
          <strong>ShipGate</strong>
          <p>Forge custom UI against the PAY demo train. This is not an Atlassian tenant.</p>
        </div>
        <nav className="wb-nav" aria-label="Surfaces">
          {(['board', 'panel', 'agent', 'mcp'] as Surface[]).map((item) => (
            <button key={item} type="button" aria-pressed={surface === item} onClick={() => setSurface(item)}>
              {item === 'board' ? 'Command board' : item === 'panel' ? 'Issue panel' : item === 'agent' ? 'Rovo agent' : 'MCP trace'}
            </button>
          ))}
        </nav>
      </header>
      <main className="frame">
        {surface === 'panel' ? (
          <div className="issue-switch" aria-label="Demo issues">
            {board.issues.map((issue) => (
              <button
                key={issue.issueKey}
                type="button"
                aria-pressed={selected === issue.issueKey}
                onClick={() => setSelected(issue.issueKey)}
              >
                {issue.issueKey}
              </button>
            ))}
          </div>
        ) : null}
        {surface === 'board' ? (
          <CommandBoard
            board={board}
            assessments={assessments}
            selectedKey={selected}
            onSelect={setSelected}
            depth={depth}
            onDepth={setDepth}
          />
        ) : null}
        {surface === 'panel' && assessment ? (
          <div className="jira-frame">
            <div className="jira-kicker">Jira issue view · {assessment.projectKey} · preview chrome</div>
            <IssuePanel assessment={assessment} depth={depth} onDepth={setDepth} />
          </div>
        ) : null}
        {surface === 'agent' ? (
          <AgentConsole
            issues={board.issues}
            selectedKey={selected}
            onSelect={setSelected}
            onRun={(action) => void run(action)}
            trace={trace}
            pending={pending}
          />
        ) : null}
        {surface === 'mcp' ? (
          <McpTrace trace={trace} pending={pending} onRunAll={() => void runAll()} />
        ) : null}
      </main>
    </div>
  );
}
