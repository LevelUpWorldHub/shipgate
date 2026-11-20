import type { Assessment } from '../../../../src/domain/types';
import { BlastGraph } from './BlastGraph';
import { Findings } from './Findings';
import { sourceLabel } from './format';
import { VerdictStamp } from './VerdictStamp';

export function IssuePanel({
  assessment,
  depth,
  onDepth,
}: {
  assessment: Assessment;
  depth: number;
  onDepth: (depth: number) => void;
}) {
  return (
    <article className="product" data-testid="issue-panel">
      <header className="product-head">
        <div>
          <p className="eyebrow">Release readiness</p>
          <h1 data-testid="issue-key">{assessment.issueKey}</h1>
          <p className="summary">{assessment.summary}</p>
          <p className="meta">
            {assessment.releaseVersion ?? 'unversioned'} · {assessment.changeClass} · {assessment.graph.anchor.status}
          </p>
        </div>
        <span className={`badge ${assessment.dataSource}`}>{sourceLabel(assessment.dataSource)}</span>
      </header>
      <div className="decision-head" style={{ marginTop: 16 }}>
        <VerdictStamp verdict={assessment.verdict} />
        <div>
          <h2 data-testid="score">{assessment.score}</h2>
          <p className="score-math">{assessment.formula}</p>
          <p className="legend">
            GO needs {assessment.thresholds.goMin}+ and no hard rules. {assessment.thresholds.conditionalMin}–{assessment.thresholds.goMin - 1} is conditional.
          </p>
        </div>
      </div>
      {assessment.hardRules.map((rule) => (
        <p className="hard" key={rule.id}>{rule.title}. {rule.detail}</p>
      ))}
      <Findings title="Deductions" items={assessment.deductions} />
      <Findings title="Notes" items={assessment.notes} />
      <h3 className="eyebrow" style={{ marginTop: 16 }}>Blast radius</h3>
      <HopControl depth={depth} onDepth={onDepth} />
      <BlastGraph graph={assessment.graph} depth={depth} />
      <details>
        <summary>Rollback checklist</summary>
        <pre className="json">{assessment.checklist.markdown}</pre>
      </details>
      {assessment.warnings.length > 0 ? <p className="warn">{assessment.warnings.join(' ')}</p> : null}
      <Provenance items={assessment.graph.provenance} />
    </article>
  );
}

export function HopControl({ depth, onDepth }: { depth: number; onDepth: (depth: number) => void }) {
  return (
    <div className="hops" role="group" aria-label="Blast hop depth">
      {[1, 2, 3].map((hop) => (
        <button key={hop} type="button" className="btn" aria-pressed={depth === hop} onClick={() => onDepth(hop)}>
          {hop} hop{hop === 1 ? '' : 's'}
        </button>
      ))}
    </div>
  );
}

function Provenance({ items }: { items: { source: string; detail: string }[] }) {
  return (
    <ul className="provenance">
      {items.map((item) => (
        <li key={item.source}>{item.source}: {item.detail}</li>
      ))}
    </ul>
  );
}
