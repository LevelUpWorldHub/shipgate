/**
 * One coherent payments platform, used only as offline fixture data.
 * The normalizer never reads this module. `wire.ts` renders it into
 * Jira, Confluence, and Teamwork Graph payloads first.
 */
export const AS_OF = '2026-11-20T18:00:00.000Z';
export const CLOUD_ID = 'fixture-cloud';
export const SITE = 'https://pay.example.atlassian.net';

export interface CatalogRow {
  service: string;
  tier: 'tier1' | 'tier2' | 'tier3';
  owner: string;
  dependsOn: string[];
}

export const CATALOG: CatalogRow[] = [
  { service: 'token-service', tier: 'tier1', owner: 'Amina Shah', dependsOn: [] },
  { service: 'checkout-api', tier: 'tier1', owner: 'Jonah Ellis', dependsOn: ['token-service', 'ledger-db'] },
  { service: 'mobile-session', tier: 'tier2', owner: 'Sofia Alvarez', dependsOn: ['token-service'] },
  { service: 'partner-gateway', tier: 'tier2', owner: 'Jonah Ellis', dependsOn: ['token-service'] },
  { service: 'partner-sandbox', tier: 'tier3', owner: 'Jonah Ellis', dependsOn: ['partner-gateway'] },
  { service: 'payments-api', tier: 'tier1', owner: 'Leo Martins', dependsOn: [] },
  { service: 'billing-receipts', tier: 'tier3', owner: 'Leo Martins', dependsOn: ['payments-api'] },
  { service: 'ledger-db', tier: 'tier1', owner: 'Priya Raman', dependsOn: [] },
  { service: 'settlements', tier: 'tier1', owner: 'Priya Raman', dependsOn: ['ledger-db'] },
  { service: 'risk-engine', tier: 'tier2', owner: 'Priya Raman', dependsOn: ['ledger-db'] },
];

export interface PageSpec {
  id: string;
  title: string;
  labels: string[];
  updatedAt: string;
  html: string;
}

export interface IssueSpec {
  key: string;
  id: string;
  summary: string;
  status: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  issueType: string;
  priority: string;
  fixVersion: string | null;
  labels: string[];
  component: string | null;
  assignee: string | null;
  paths: string[];
  description: string;
  subtasks?: IssueSpec[];
  blockers?: IssueSpec[];
  remotePageIds: string[];
  updatedAt: string;
}

const tokenRunbook = page(
  '4421',
  'Runbook: Token rotation',
  ['runbook'],
  '2026-04-20T18:00:00.000Z',
  `
  <p>Tracks: PAY-214</p>
  <p>Applies to: 1.9.0</p>
  <h2>Scope</h2><p>token-service</p>
  <h2>Rollback</h2><p>Revert the signer feature flag and restore the previous key ring.</p>
  <h2>Verification</h2><p>Mint a canary token and call checkout-api /session.</p>
  <h2>Owners</h2><p>token-service: Amina Shah</p>
  `,
);

const paymentsRunbook = page(
  '4502',
  'Runbook: Payments hotfix',
  ['runbook'],
  '2026-11-19T18:00:00.000Z',
  `
  <p>Tracks: PAY-310</p>
  <p>Applies to: 2.4.1</p>
  <h2>Scope</h2><p>payments-api and billing-receipts</p>
  <h2>Rollback</h2><p>Redeploy payments-api v2.4.0 and clear the idempotency window flag.</p>
  <h2>Rollback test evidence</h2><p>Drill completed on staging 19 Nov 2026, passed.</p>
  <h2>Verification</h2><p>Replay the duplicate charge fixture and expect one capture.</p>
  <h2>Owners</h2><p>payments-api: Leo Martins</p>
  <h2>Communications</h2><p>Post in #pay-release before production promotion.</p>
  `,
);

const ledgerRunbook = page(
  '4610',
  'Runbook: Ledger schema migration',
  ['runbook'],
  '2026-10-31T18:00:00.000Z',
  `
  <p>Tracks: PAY-118</p>
  <p>Applies to: 2.6.0</p>
  <h2>Scope</h2><p>ledger-db, settlements</p>
  <h2>Rollback</h2><p>Restore the ledger snapshot taken before the partition cut.</p>
  <h2>Rollback test evidence</h2><p>Snapshot restore untested for v3.</p>
  <h2>Verification</h2><p>Compare settlement totals against the pre-cut checksum.</p>
  <h2>Owners</h2><p>ledger-db: Priya Raman</p>
  `,
);

const retryRunbook = page(
  '4704',
  'Runbook: Partner retry budget',
  ['runbook'],
  '2026-11-01T18:00:00.000Z',
  `
  <p>Tracks: PAY-256</p>
  <p>Applies to: 2.4.2</p>
  <h2>Scope</h2><p>partner-gateway and partner-sandbox</p>
  <h2>Rollback</h2><p>Revert the retry policy config map to the previous budget.</p>
  <h2>Rollback test evidence</h2><p>Rollback test: not recorded.</p>
  <h2>Verification</h2><p>Confirm partner-sandbox still answers within the old timeout.</p>
  <h2>Owners</h2><p>partner-gateway: Jonah Ellis</p>
  `,
);

const adrToken = page(
  '4801',
  'ADR-041 Token format v2',
  ['adr', 'adr-proposed'],
  '2026-08-01T18:00:00.000Z',
  `<p>Tracks: PAY-214</p><p>Status: Proposed</p><p>Applies to: 2.4.0</p><p>Replace the signer with a versioned key ring.</p>`,
);

const adrPayments = page(
  '4812',
  'ADR-012 Payment idempotency',
  ['adr', 'adr-accepted'],
  '2026-11-12T18:00:00.000Z',
  `<p>Tracks: PAY-310</p><p>Status: Accepted</p><p>Applies to: 2.4.1</p><p>Idempotency keys are required on capture.</p>`,
);

const adrLedger = page(
  '4820',
  'ADR-088 Online schema change',
  ['adr', 'adr-accepted'],
  '2026-09-02T18:00:00.000Z',
  `<p>Tracks: PAY-118</p><p>Status: Accepted</p><p>Applies to: 2.6.0</p><p>Online partition changes require a rehearsed snapshot restore.</p>`,
);

const catalog = page('9001', 'Payments service catalog', ['service-catalog'], '2026-11-15T18:00:00.000Z', catalogHtml());

export const PAGES: PageSpec[] = [
  tokenRunbook,
  paymentsRunbook,
  ledgerRunbook,
  retryRunbook,
  adrToken,
  adrPayments,
  adrLedger,
  catalog,
];

const blockerDrill: IssueSpec = {
  key: 'PAY-215',
  id: '10215',
  summary: 'Rollback drill for token rotation',
  status: 'To Do',
  statusCategory: 'new',
  issueType: 'Sub-task',
  priority: 'High',
  fixVersion: '2.4.0',
  labels: ['release-blocker'],
  component: 'token-service',
  assignee: 'Amina Shah',
  paths: [],
  description: 'Run the signer rollback drill on staging.',
  remotePageIds: [],
  updatedAt: '2026-11-18T18:00:00.000Z',
};

const blockerSnapshot: IssueSpec = {
  key: 'DATA-77',
  id: '20077',
  summary: 'Confirm snapshot RPO before ledger cut',
  status: 'In Progress',
  statusCategory: 'indeterminate',
  issueType: 'Task',
  priority: 'Highest',
  fixVersion: null,
  labels: ['release-blocker'],
  component: 'ledger-db',
  assignee: 'Priya Raman',
  paths: [],
  description: 'RPO for the ledger snapshot is not signed off.',
  remotePageIds: [],
  updatedAt: '2026-11-20T12:00:00.000Z',
};

export const ISSUES: IssueSpec[] = [
  {
    key: 'PAY-214',
    id: '10214',
    summary: 'Auth token rotation v2.4',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Story',
    priority: 'High',
    fixVersion: '2.4.0',
    labels: ['change:auth', 'service:token-service', 'tier:1'],
    component: 'token-service',
    assignee: 'Amina Shah',
    paths: ['src/auth/TokenSigner.java', 'src/auth/TokenKeyRing.java'],
    description: 'Rotate the token signer to the v2 key ring before the 2.4 train leaves.',
    subtasks: [blockerDrill],
    remotePageIds: ['4421', '4801'],
    updatedAt: '2026-11-19T18:00:00.000Z',
  },
  {
    key: 'PAY-310',
    id: '10310',
    summary: 'Payments hotfix for duplicate capture',
    status: 'In Review',
    statusCategory: 'indeterminate',
    issueType: 'Bug',
    priority: 'High',
    fixVersion: '2.4.1',
    labels: ['change:payments', 'service:payments-api', 'tier:1'],
    component: 'payments-api',
    assignee: 'Leo Martins',
    paths: ['src/charge/IdempotencyRetry.java', 'src/test/HotfixRollbackTest.java'],
    description: 'Stop a retry from capturing a charge twice. Staging drill passed.',
    remotePageIds: ['4502', '4812'],
    updatedAt: '2026-11-20T15:00:00.000Z',
  },
  {
    key: 'PAY-118',
    id: '10118',
    summary: 'Ledger schema migration v3',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Story',
    priority: 'Highest',
    fixVersion: '3.0.0',
    labels: ['change:migration', 'service:ledger-db', 'tier:1'],
    component: 'ledger-db',
    assignee: 'Priya Raman',
    paths: ['src/db/V3__partition_ledger.sql', 'src/db/LedgerWriter.java'],
    description: 'Partition the ledger tables. A SEV1 rehearsal is still open.',
    blockers: [blockerSnapshot],
    remotePageIds: ['4610', '4820'],
    updatedAt: '2026-11-20T16:00:00.000Z',
  },
  {
    key: 'PAY-256',
    id: '10256',
    summary: 'Bound the partner retry budget',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Story',
    priority: 'Medium',
    fixVersion: '2.4.2',
    labels: ['change:observability', 'service:partner-gateway', 'tier:2'],
    component: 'partner-gateway',
    assignee: 'Jonah Ellis',
    paths: ['src/retry/PartnerRetryPolicy.java'],
    description: 'Cap partner retries so a slow upstream cannot stampede the gateway.',
    remotePageIds: ['4704'],
    updatedAt: '2026-11-18T18:00:00.000Z',
  },
];

export const INCIDENTS: IssueSpec[] = [
  {
    key: 'INC-904',
    id: '10904',
    summary: 'Ledger replication lag during partition rehearsal',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    issueType: 'Incident',
    priority: 'Highest',
    fixVersion: null,
    labels: ['sev1', 'service:ledger-db'],
    component: 'ledger-db',
    assignee: 'Priya Raman',
    paths: [],
    description: 'Replication lag climbed above the partition rehearsal budget.',
    remotePageIds: [],
    updatedAt: '2026-11-20T17:00:00.000Z',
  },
  {
    key: 'INC-771',
    id: '10771',
    summary: 'Partner gateway timeouts after signer deploy',
    status: 'Done',
    statusCategory: 'done',
    issueType: 'Incident',
    priority: 'Low',
    fixVersion: null,
    labels: ['sev3', 'service:partner-gateway'],
    component: 'partner-gateway',
    assignee: 'Jonah Ellis',
    paths: [],
    description: 'Closed after the signer timeout was raised. Historical only.',
    remotePageIds: [],
    updatedAt: '2026-10-11T18:00:00.000Z',
  },
];

export interface PullSpec {
  issueKey: string;
  id: string;
  title: string;
  status: string;
  repository: string;
  updatedAt: string;
}

export const PULLS: PullSpec[] = [
  {
    issueKey: 'PAY-214',
    id: '882',
    title: 'Rotate token signer to v2',
    status: 'MERGED',
    repository: 'token-service',
    updatedAt: '2026-11-18T18:00:00.000Z',
  },
  {
    issueKey: 'PAY-310',
    id: '1901',
    title: 'Fix double-charge idempotency window',
    status: 'MERGED',
    repository: 'payments-api',
    updatedAt: '2026-11-20T14:00:00.000Z',
  },
  {
    issueKey: 'PAY-118',
    id: '440',
    title: 'Partition ledger tables',
    status: 'OPEN',
    repository: 'ledger',
    updatedAt: '2026-11-20T16:30:00.000Z',
  },
  {
    issueKey: 'PAY-256',
    id: '512',
    title: 'Bound partner retry budget',
    status: 'MERGED',
    repository: 'partner-gateway',
    updatedAt: '2026-11-17T18:00:00.000Z',
  },
];

export interface DeploySpec {
  issueKey: string;
  service: string;
  environment: string;
  state: string;
  version: string;
  updatedAt: string;
}

export const DEPLOYS: DeploySpec[] = [
  { issueKey: 'PAY-214', service: 'token-service', environment: 'production', state: 'successful', version: 'v2.3.4', updatedAt: '2026-11-02T18:00:00.000Z' },
  { issueKey: 'PAY-310', service: 'payments-api', environment: 'staging', state: 'successful', version: 'v2.4.1', updatedAt: '2026-11-20T16:00:00.000Z' },
  { issueKey: 'PAY-310', service: 'payments-api', environment: 'production', state: 'successful', version: 'v2.4.0', updatedAt: '2026-11-18T18:00:00.000Z' },
  { issueKey: 'PAY-118', service: 'ledger-db', environment: 'production', state: 'successful', version: 'v2.6.2', updatedAt: '2026-11-14T18:00:00.000Z' },
  { issueKey: 'PAY-118', service: 'ledger-db', environment: 'staging', state: 'failed', version: 'v3.0.0-rc1', updatedAt: '2026-11-20T17:30:00.000Z' },
  { issueKey: 'PAY-256', service: 'partner-gateway', environment: 'production', state: 'successful', version: 'v2.4.0', updatedAt: '2026-11-11T18:00:00.000Z' },
];

export function findIssue(key: string): IssueSpec | undefined {
  return (
    ISSUES.find((issue) => issue.key === key) ??
    ISSUES.flatMap((issue) => issue.subtasks ?? []).find((issue) => issue.key === key) ??
    ISSUES.flatMap((issue) => issue.blockers ?? []).find((issue) => issue.key === key) ??
    INCIDENTS.find((issue) => issue.key === key)
  );
}

function page(id: string, title: string, labels: string[], updatedAt: string, html: string): PageSpec {
  return { id, title, labels, updatedAt, html };
}

function catalogHtml(): string {
  const rows = CATALOG.map(
    (row) =>
      `<tr><td>${row.service}</td><td>${row.tier}</td><td>${row.owner}</td><td>${row.dependsOn.join(', ')}</td></tr>`,
  ).join('');
  return `<table><tr><th>service</th><th>tier</th><th>owner</th><th>depends_on</th></tr>${rows}</table>`;
}
