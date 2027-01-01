import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ActionResult, Assessment, ProjectBoard } from '../../../src/domain/types';
import { AgentConsole, type TraceItem } from './components/AgentConsole';
import { CommandBoard } from './components/CommandBoard';
import { IssuePanel } from './components/IssuePanel';
import { McpTrace } from './components/McpTrace';
import { callForge, readContext } from './forge/api';
import './styles.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/fraunces/600.css';

type Tab = 'board' | 'agent' | 'mcp';

function ForgeApp() {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'unlicensed'>('loading');
  const [licenseNote, setLicenseNote] = useState<string | null>(null);
  const [message, setMessage] = useState('Reading Jira context…');
  const [mode, setMode] = useState<'issue' | 'project'>('project');
  const [demo, setDemo] = useState(false);
  const [board, setBoard] = useState<ProjectBoard | null>(null);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [panel, setPanel] = useState<Assessment | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [depth, setDepth] = useState(1);
  const [tab, setTab] = useState<Tab>('board');
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [pending, setPending] = useState(false);
  const traceSeq = useRef(0);

  async function load(useDemo: boolean) {
    setPhase('loading');
    setMessage(useDemo ? 'Loading the PAY demo train…' : 'Reading this Jira site…');
    try {
      // The server decides the license from context.license; the UI only displays it.
      const status = await callForge<{ ok: boolean; license?: { licensed: boolean; state: string } }>('getLicenseStatus', {});
      if (status.license && !status.license.licensed) {
        setPhase('unlicensed');
        return;
      }
      setLicenseNote(status.license?.state === 'trial' ? 'Trial license active.' : null);
      const context = await readContext();
      const issueKey = context.extension?.issue?.key;
      const projectKey = context.extension?.project?.key;
      const isIssue = context.extension?.type?.includes('issuePanel') || Boolean(issueKey && !projectKey);
      if (isIssue) {
        setMode('issue');
        const response = await callForge<{ ok: boolean; assessment?: Assessment; error?: { message: string } }>(
          'getReleaseAssessment',
          { issueKey, fixture: useDemo },
        );
        if (!response.ok || !response.assessment) throw new Error(response.error?.message ?? 'No assessment.');
        setPanel(response.assessment);
        setSelected(response.assessment.issueKey);
      } else {
        setMode('project');
        const response = await callForge<{
          ok: boolean;
          board?: ProjectBoard;
          assessments?: Assessment[];
          error?: { message: string };
        }>('getProjectBoard', { projectKey, fixture: useDemo });
        if (!response.ok || !response.board) throw new Error(response.error?.message ?? 'No project board.');
        setBoard(response.board);
        setAssessments(response.assessments ?? []);
        setSelected(response.board.featuredIssueKey);
      }
      setDemo(useDemo);
      setPhase('ready');
    } catch (error) {
      setPhase('error');
      setMessage(error instanceof Error ? error.message : 'ShipGate could not reach Jira.');
    }
  }

  useEffect(() => {
    void load(false);
  }, []);

  async function run(action: string) {
    if (!selected) return;
    setPending(true);
    const result = await callForge<ActionResult>('runShipgateAction', {
      action,
      issueKey: selected,
      fixture: demo,
      maxDepth: depth,
    });
    traceSeq.current += 1;
    setTrace((current) => [{ id: `${action}-${traceSeq.current}`, action, issueKey: selected, result }, ...current].slice(0, 12));
    setPending(false);
  }

  if (phase === 'loading') {
    return (
      <main className="frame" aria-busy="true">
        <p className="eyebrow">{message}</p>
        <div className="skeleton" />
        <div className="skeleton" />
      </main>
    );
  }
  if (phase === 'error') {
    return (
      <main className="frame">
        <div className="error-box">
          <h1>ShipGate could not load</h1>
          <p>{message}</p>
          <p>Judges without a tenant can run <code>npm run preview</code>. Inside Jira, you can still load the labeled demo train.</p>
          <button type="button" className="btn primary" onClick={() => void load(true)}>Load the PAY demo train</button>
        </div>
      </main>
    );
  }

  if (phase === 'unlicensed') {
    return (
      <main className="frame">
        <div className="error-box" role="alert" data-testid="unlicensed">
          <h1>ShipGate is not licensed on this site</h1>
          <p>The subscription for ShipGate + Sprint Sentinel is inactive or has ended, so release verdicts, blast radius, and the agent actions are paused.</p>
          <p>A site admin can start or renew the subscription in Atlassian Administration, under Manage apps.</p>
          <button type="button" className="btn" onClick={() => void load(false)}>Check again</button>
        </div>
      </main>
    );
  }

  const issues = board?.issues ?? (panel ? [{
    issueKey: panel.issueKey,
    summary: panel.summary,
    releaseVersion: panel.releaseVersion,
    changeClass: panel.changeClass,
    status: panel.graph.anchor.status,
    verdict: panel.verdict,
    score: panel.score,
    hardRuleCount: panel.hardRules.length,
    topRisk: panel.hardRules[0]?.title ?? panel.deductions[0]?.title ?? 'No open deductions',
  }] : []);

  return (
    <main>
      {licenseNote ? <p className="eyebrow" data-testid="license-trial">{licenseNote}</p> : null}
      {mode === 'issue' && panel ? <IssuePanel assessment={panel} depth={depth} onDepth={setDepth} /> : null}
      {mode === 'project' && board ? (
        <>
          <nav className="page-nav" aria-label="ShipGate pages">
            {(
              [
                ['board', 'Command board'],
                ['agent', 'Rovo agent'],
                ['mcp', 'MCP trace'],
              ] as const
            ).map(([item, label]) => (
              <button key={item} type="button" aria-pressed={tab === item} onClick={() => setTab(item)}>
                {label}
              </button>
            ))}
            <button type="button" onClick={() => void load(!demo)}>{demo ? 'Back to live site' : 'Load PAY demo'}</button>
          </nav>
          {tab === 'board' ? (
            <CommandBoard
              board={board}
              assessments={assessments}
              selectedKey={selected}
              onSelect={setSelected}
              depth={depth}
              onDepth={setDepth}
              onDemo={() => void load(true)}
            />
          ) : null}
          {tab === 'agent' ? (
            <AgentConsole
              issues={issues}
              selectedKey={selected ?? issues[0]?.issueKey ?? ''}
              onSelect={setSelected}
              onRun={(action) => void run(action)}
              trace={trace}
              pending={pending}
            />
          ) : null}
          {tab === 'mcp' ? (
            <McpTrace
              trace={trace}
              pending={pending}
              onRunAll={() => {
                void (async () => {
                  for (const action of ['evaluate-release-readiness', 'trace-blast-radius', 'draft-rollback-checklist', 'check-runbook-drift']) {
                    await run(action);
                  }
                })();
              }}
            />
          ) : null}
        </>
      ) : null}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ForgeApp />
  </StrictMode>,
);
