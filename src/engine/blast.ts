import type { BlastEdge, BlastNode, BlastResult, ContextGraph, IncidentNode } from '../domain/types';
import { DEFAULT_BLAST_DEPTH, MAX_BLAST_DEPTH, TIER_IMPACT } from './rules';

export interface BlastOptions {
  maxDepth?: number;
}

/**
 * Consumer traversal. From each changed service, walk only "who depends on me".
 * We do not follow a service's own dependencies, so an auth change does not
 * inherit the database blast of a downstream API. Cycles terminate via a visited set.
 */
export function traceBlastRadius(graph: ContextGraph, options: BlastOptions = {}): BlastResult {
  const requested = options.maxDepth ?? DEFAULT_BLAST_DEPTH;
  const maxDepth = Math.min(MAX_BLAST_DEPTH, Math.max(0, Math.floor(requested)));
  const byName = new Map(graph.services.map((service) => [service.name, service]));
  const consumers = new Map<string, string[]>();
  for (const edge of graph.dependencies) {
    const list = consumers.get(edge.to) ?? [];
    list.push(edge.from);
    consumers.set(edge.to, list);
  }

  const changed = graph.changedServiceIds.filter((id) => byName.has(id));
  const nodes: BlastNode[] = [];
  const edges: BlastEdge[] = [];
  const seen = new Set<string>();
  const queue: { id: string; depth: number; via: string | null }[] = [];
  for (const id of changed) {
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push({ id, depth: 0, via: null });
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const service = byName.get(current.id);
    if (!service) continue;
    const incidents = incidentsFor(graph.incidents, service.name);
    const active = incidents.filter((incident) => incident.active);
    const historical = incidents.filter((incident) => !incident.active);
    const severityBoost = active.some((incident) => incident.severity === 'sev1')
      ? 2.5
      : active.some((incident) => incident.severity === 'sev2')
        ? 1.8
        : 1;
    const depthFactor = 1 / (1 + current.depth * 0.5);
    const impact = Math.round(TIER_IMPACT[service.criticality] * depthFactor * severityBoost);
    const reasons = [];
    if (current.depth === 0) reasons.push('Changed by this release');
    if (current.via) reasons.push(`Depends on ${current.via}`);
    if (active.length) reasons.push(`Active incident: ${active.map((item) => item.key).join(', ')}`);
    if (historical.length) {
      reasons.push(`Historical incident: ${historical.map((item) => item.key).join(', ')}`);
    }
    nodes.push({
      serviceId: service.name,
      name: service.name,
      depth: current.depth,
      criticality: service.criticality,
      impact,
      reasons,
      activeIncidents: active.map((incident) => incident.key),
      historicalIncidents: historical.map((incident) => incident.key),
    });
    if (current.via) {
      edges.push({ from: current.id, to: current.via, relation: 'depends_on' });
    }
    if (current.depth >= maxDepth) continue;
    for (const next of consumers.get(current.id) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push({ id: next, depth: current.depth + 1, via: current.id });
    }
  }

  const direct = nodes.filter((node) => node.depth === 1);
  const heavyDirect = direct.filter((node) => node.criticality === 'tier1' || node.criticality === 'tier2');
  const wide = heavyDirect.length >= 2 || direct.length >= 3;
  const maxSeverityOnPath = nodes.some((node) =>
    graph.incidents.some(
      (incident) => incident.active && incident.severity === 'sev1' && node.activeIncidents.includes(incident.key),
    ),
  )
    ? 'sev1'
    : nodes.some((node) => node.activeIncidents.length > 0 && maxSev(graph, node) === 'sev2')
      ? 'sev2'
      : nodes.some((node) => node.activeIncidents.length > 0)
        ? 'sev3'
        : 'none';

  return {
    maxDepth,
    changedServiceIds: changed,
    nodes,
    edges,
    wide,
    maxSeverityOnPath,
    totalImpact: nodes.reduce((sum, node) => sum + node.impact, 0),
  };
}

function incidentsFor(incidents: IncidentNode[], service: string): IncidentNode[] {
  return incidents.filter((incident) => incident.services.includes(service));
}

function maxSev(graph: ContextGraph, node: BlastNode): 'sev1' | 'sev2' | 'sev3' | 'unknown' {
  const related = graph.incidents.filter((incident) => node.activeIncidents.includes(incident.key));
  if (related.some((incident) => incident.severity === 'sev1')) return 'sev1';
  if (related.some((incident) => incident.severity === 'sev2')) return 'sev2';
  if (related.some((incident) => incident.severity === 'sev3')) return 'sev3';
  return 'unknown';
}
