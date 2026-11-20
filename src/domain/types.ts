/**
 * ShipGate domain types. Wire shapes stay in the graph normalizer;
 * these are the internal context-graph and verdict models.
 */

export type ChangeClass =
  | 'auth'
  | 'migration'
  | 'payments'
  | 'observability'
  | 'hotfix'
  | 'other';

export type Verdict = 'GO' | 'CONDITIONAL' | 'NO_GO';

export type Criticality = 'tier1' | 'tier2' | 'tier3';

export type DataSource = 'live' | 'fixture';

export type NodeKind =
  | 'issue'
  | 'service'
  | 'runbook'
  | 'adr'
  | 'pull_request'
  | 'deployment'
  | 'incident'
  | 'person'
  | 'blocker';

export type EdgeRelation =
  | 'changes'
  | 'depends_on'
  | 'documents'
  | 'owned_by'
  | 'blocked_by'
  | 'deployed'
  | 'implemented_by'
  | 'incident_on';

export interface GraphNode {
  id: string;
  kind: NodeKind;
  title: string;
  subtitle: string;
  status: string;
  url: string | null;
  criticality: Criticality | null;
  meta: Record<string, string | number | boolean | null>;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  relation: EdgeRelation;
  reason: string;
}

export interface ServiceNode {
  id: string;
  name: string;
  criticality: Criticality;
  owner: string | null;
}

export interface Dependency {
  from: string;
  to: string;
  relation: 'depends_on';
}

export interface DocSection {
  heading: string;
  body: string;
}

export interface RunbookDoc {
  pageId: string;
  title: string;
  url: string | null;
  appliesToVersion: string | null;
  updatedAt: string | null;
  sections: DocSection[];
  scopeText: string;
  rollbackText: string;
  rollbackTestText: string;
  plainText: string;
}

export interface AdrDoc {
  pageId: string;
  title: string;
  url: string | null;
  status: 'accepted' | 'proposed' | 'unknown';
  appliesToVersion: string | null;
  updatedAt: string | null;
}

export interface PullRequestNode {
  id: string;
  title: string;
  url: string | null;
  status: string;
  repository: string | null;
  updatedAt: string | null;
}

export interface DeploymentNode {
  id: string;
  service: string | null;
  environment: string;
  state: string;
  version: string | null;
  url: string | null;
  updatedAt: string | null;
}

export interface IncidentNode {
  key: string;
  summary: string;
  severity: 'sev1' | 'sev2' | 'sev3' | 'unknown';
  active: boolean;
  status: string;
  services: string[];
  url: string | null;
  updatedAt: string | null;
}

export interface BlockerNode {
  key: string;
  summary: string;
  status: string;
  priority: string;
  url: string | null;
  via: 'link' | 'subtask';
}

export interface PersonNode {
  id: string;
  name: string;
  role: string;
}

export interface Provenance {
  source: string;
  detail: string;
}

export interface ContextGraph {
  anchor: {
    key: string;
    numericId: string;
    summary: string;
    status: string;
    statusCategory: string;
    issueType: string;
    priority: string;
    releaseVersion: string | null;
    changeClass: ChangeClass;
    assignee: string | null;
    projectKey: string;
    projectName: string;
    paths: string[];
    labels: string[];
    url: string | null;
  };
  services: ServiceNode[];
  dependencies: Dependency[];
  changedServiceIds: string[];
  runbook: RunbookDoc | null;
  adr: AdrDoc | null;
  pullRequests: PullRequestNode[];
  deployments: DeploymentNode[];
  incidents: IncidentNode[];
  blockers: BlockerNode[];
  people: PersonNode[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  warnings: string[];
  provenance: Provenance[];
  dataSource: DataSource;
}

export interface Finding {
  id: string;
  code: string;
  severity: 'hard' | 'deduction' | 'note';
  points: number;
  title: string;
  detail: string;
  evidenceIds: string[];
}

export interface BlastNode {
  serviceId: string;
  name: string;
  depth: number;
  criticality: Criticality;
  impact: number;
  reasons: string[];
  activeIncidents: string[];
  historicalIncidents: string[];
}

export interface BlastEdge {
  from: string;
  to: string;
  relation: 'depends_on';
}

export interface BlastResult {
  maxDepth: number;
  changedServiceIds: string[];
  nodes: BlastNode[];
  edges: BlastEdge[];
  wide: boolean;
  maxSeverityOnPath: 'none' | 'sev3' | 'sev2' | 'sev1';
  totalImpact: number;
}

export interface DriftItem {
  code: string;
  points: number;
  title: string;
  detail: string;
  evidenceIds: string[];
}

export interface DriftReport {
  runbookPageId: string | null;
  items: DriftItem[];
}

export interface ChecklistStep {
  order: number;
  phase: string;
  text: string;
  owner: string | null;
  blocking: boolean;
}

export interface Checklist {
  title: string;
  readyToExecute: boolean;
  steps: ChecklistStep[];
  markdown: string;
}

export interface Assessment {
  issueKey: string;
  summary: string;
  projectKey: string;
  projectName: string;
  releaseVersion: string | null;
  changeClass: ChangeClass;
  verdict: Verdict;
  score: number;
  pointsDeducted: number;
  formula: string;
  thresholds: { goMin: number; conditionalMin: number };
  hardRules: Finding[];
  deductions: Finding[];
  notes: Finding[];
  blast: BlastResult;
  drift: DriftReport;
  checklist: Checklist;
  graph: ContextGraph;
  narrative: string;
  dataSource: DataSource;
  warnings: string[];
}

export interface BoardIssue {
  issueKey: string;
  summary: string;
  releaseVersion: string | null;
  changeClass: ChangeClass;
  status: string;
  verdict: Verdict;
  score: number;
  hardRuleCount: number;
  topRisk: string;
}

export interface ProjectBoard {
  projectKey: string;
  projectName: string;
  issues: BoardIssue[];
  featuredIssueKey: string | null;
  dataSource: DataSource;
  warnings: string[];
}

export interface ActionResult {
  ok: boolean;
  action: string;
  issueKey: string | null;
  dataSource: DataSource | null;
  summary: string;
  assessment?: Assessment;
  blast?: BlastResult;
  checklist?: Checklist;
  drift?: DriftReport;
  error?: { code: string; message: string };
}

export class ShipGateError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ShipGateError';
  }
}
