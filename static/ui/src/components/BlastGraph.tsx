import { useEffect, useMemo, useState } from 'react';
import type { ContextGraph, GraphNode } from '../../../../src/domain/types';
import { traceBlastRadius } from '../../../../src/engine/blast';

const COL_W = 210;
const GAP_X = 28;
const ROW_H = 78;
const PAD = 10;

export function BlastGraph({ graph, depth }: { graph: ContextGraph; depth: number }) {
  const blast = useMemo(() => traceBlastRadius(graph, { maxDepth: depth }), [graph, depth]);
  const placed = useMemo(() => layout(graph, new Set(blast.nodes.map((node) => node.serviceId))), [graph, blast]);
  const [selected, setSelected] = useState<string | null>(`issue:${graph.anchor.key}`);
  useEffect(() => {
    setSelected(`issue:${graph.anchor.key}`);
  }, [graph.anchor.key]);
  const selectedNode = placed.find((item) => item.node.id === selected)?.node ?? null;
  const width = PAD * 2 + 4 * COL_W + 3 * GAP_X;
  const rows = Math.max(1, ...placed.map((item) => item.row + 1));
  const height = PAD * 2 + rows * ROW_H;

  return (
    <div>
      <p className="legend">Columns, left to right: release, change, downstream, evidence.</p>
      <div className="graph-canvas" style={{ height }}>
        <div style={{ width, height, position: 'relative' }}>
        <svg width={width} height={height} aria-hidden="true">
          {graph.edges.map((edge) => {
            const from = placed.find((item) => item.node.id === edge.from);
            const to = placed.find((item) => item.node.id === edge.to);
            if (!from || !to) return null;
            const x1 = center(from).x;
            const y1 = center(from).y;
            const x2 = center(to).x;
            const y2 = center(to).y;
            const mid = (x1 + x2) / 2;
            return (
              <path
                key={edge.id}
                d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="#8d8476"
                strokeWidth="1.25"
              />
            );
          })}
        </svg>
          {placed.map((item) => (
            <button
              key={item.node.id}
              type="button"
              className={`gnode ${item.node.kind} ${selected === item.node.id ? 'selected' : ''}`}
              style={{
                left: PAD + item.column * (COL_W + GAP_X),
                top: PAD + item.row * ROW_H,
                width: COL_W,
                height: 68,
              }}
              aria-pressed={selected === item.node.id}
              onClick={() => setSelected(item.node.id)}
            >
              <strong>{item.node.title}</strong>
              <span>{item.node.subtitle || item.node.status}</span>
            </button>
          ))}
        </div>
      </div>
      {selectedNode ? (
        <div className="detail">
          <strong>{selectedNode.title}</strong>
          <p>{selectedNode.subtitle}</p>
          <p>{selectedNode.status}{selectedNode.url ? ` · ${selectedNode.url}` : ''}</p>
        </div>
      ) : null}
      <h3 className="eyebrow">Blast roster</h3>
      <ul className="roster">
        {blast.nodes.map((node) => (
          <li key={node.serviceId} data-testid={`service-${node.serviceId}`}>
            <button type="button" onClick={() => setSelected(`service:${node.serviceId}`)}>
              {node.depth === 0 ? 'Changed' : `${node.depth} hop`} · {node.name} · {node.criticality} · impact {node.impact}
            </button>
            <div>{node.reasons.join(' · ')}</div>
          </li>
        ))}
      </ul>
      <p className="legend">The stamped score uses a 1-hop blast. Extra hops are investigative and do not rescore the release.</p>
    </div>
  );
}

function center(item: { column: number; row: number }) {
  return {
    x: PAD + item.column * (COL_W + GAP_X) + COL_W / 2,
    y: PAD + item.row * ROW_H + 34,
  };
}

function layout(graph: ContextGraph, blastIds: Set<string>) {
  const columns: GraphNode[][] = [[], [], [], []];
  for (const node of graph.nodes) {
    const column = columnFor(node, blastIds);
    if (column === null) continue;
    columns[column].push(node);
  }
  return columns.flatMap((column, columnIndex) =>
    column.map((node, row) => ({ node, column: columnIndex, row })),
  );
}

function columnFor(node: GraphNode, blastIds: Set<string>): number | null {
  if (node.kind === 'issue' || node.kind === 'blocker') return 0;
  if (node.kind === 'pull_request' || node.kind === 'deployment') return 1;
  if (node.kind === 'service') {
    if (node.status === 'changed') return 1;
    return blastIds.has(node.title) ? 2 : null;
  }
  return 3;
}
