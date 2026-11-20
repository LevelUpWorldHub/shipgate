import type { Assessment, ProjectBoard } from '../../../../src/domain/types';
import { BlastGraph } from './BlastGraph';
import { Findings } from './Findings';
import { sourceLabel, verdictClass } from './format';
import { HopControl } from './IssuePanel';
import { VerdictStamp } from './VerdictStamp';

export function CommandBoard({
  board,
  assessments,
  selectedKey,
  onSelect,
  depth,
  onDepth,
  onDemo,
}: {
  board: ProjectBoard;
  assessments: Assessment[];
  selectedKey: string | null;
  onSelect: (issueKey: string) => void;
  depth: number;
  onDepth: (depth: number) => void;
  onDemo?: () => void;
}) {
  const selected = assessments.find((item) => item.issueKey === selectedKey) ?? assessments[0] ?? null;
  return (
    <section className="product" data-testid="command-board">
      <header className="product-head">
        <div>
          <p className="eyebrow">Release command board</p>
          <h1>{board.projectName}</h1>
          <p className="meta">Featured risk {board.featuredIssueKey ?? 'none'} · {board.issues.length} release candidates</p>
        </div>
        <span className={`badge ${board.dataSource}`}>{sourceLabel(board.dataSource)}</span>
      </header>
      {board.issues.length === 0 ? (
        <div className="error-box" style={{ marginTop: 16 }}>
          <h2>No release candidates</h2>
          <p>ShipGate scores issues that still have a fix version and are not done. Nothing in {board.projectKey} matched.</p>
          {onDemo ? (
            <button type="button" className="btn primary" onClick={onDemo}>Load the PAY demo train</button>
          ) : null}
        </div>
      ) : (
        <div className="board" style={{ marginTop: 16 }}>
          <div className="card-list" role="list">
            {board.issues.map((issue) => (
              <button
                key={issue.issueKey}
                type="button"
                className="issue-card"
                aria-pressed={issue.issueKey === selected?.issueKey}
                onClick={() => onSelect(issue.issueKey)}
              >
                <VerdictStamp verdict={issue.verdict} size="sm" />
                <span>
                  <span className="key">{issue.issueKey} · {issue.score}</span>
                  <strong style={{ display: 'block' }}>{issue.summary}</strong>
                  <span className={`risk ${verdictClass(issue.verdict)}`}>{issue.topRisk}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="graph-wrap">
            {selected ? (
              <>
                <h2>{selected.issueKey}</h2>
                <p className="meta">{selected.summary}</p>
                <HopControl depth={depth} onDepth={onDepth} />
                <BlastGraph graph={selected.graph} depth={depth} />
              </>
            ) : null}
          </div>
          <aside className="decision">
            {selected ? (
              <>
                <VerdictStamp verdict={selected.verdict} />
                <p className="score-math" data-testid="board-score">{selected.score} · {selected.formula}</p>
                {selected.hardRules.map((rule) => (
                  <p className="hard" key={rule.id}>{rule.title}</p>
                ))}
                <Findings title="Why" items={[...selected.hardRules, ...selected.deductions].slice(0, 6)} />
                <p className="legend">{selected.narrative}</p>
              </>
            ) : null}
          </aside>
        </div>
      )}
      {board.warnings.length > 0 ? <p className="warn">{board.warnings.join(' ')}</p> : null}
    </section>
  );
}
