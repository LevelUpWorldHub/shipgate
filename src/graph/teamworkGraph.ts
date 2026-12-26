/**
 * Teamwork Graph + Jira + Confluence ingestion.
 *
 * Live calls:
 * - Jira and Confluence use `api.asUser().requestJira` / `requestConfluence`, so a
 *   caller only sees issues and pages they can browse. There is no background
 *   trigger in this app, so no read needs the app principal.
 * - Teamwork Graph uses `api.asUser().requestTeamworkGraph`. Forge does not
 *   allow the app principal to query the graph; the documented entry point
 *   is the user-scoped client. Curated fields are used (raw Cypher is closed
 *   to new apps). An app also cannot ship a custom connector and call the
 *   GraphQL API at the same time, so ShipGate consumes the graph and folds
 *   Jira, Confluence, deployments, and pull requests into an in-app context graph.
 */
import { assertIssueKey, assertPageId, assertProjectKey, issueAri, projectKeyFromIssue } from '../domain/guards';
import type {
  AdrDoc,
  ChangeClass,
  ContextGraph,
  Criticality,
  DataSource,
  Dependency,
  DeploymentNode,
  EdgeRelation,
  GraphEdge,
  GraphNode,
  IncidentNode,
  PersonNode,
  PullRequestNode,
  RunbookDoc,
  ServiceNode,
} from '../domain/types';
import { ShipGateError } from '../domain/types';
import { adfToText, extractAppliesTo, extractChangedPaths, parseHtmlSections, parseHtmlTable, sectionByHeading } from '../engine/parseText';

export const ISSUE_FIELDS =
  'summary,description,status,issuetype,priority,labels,components,fixVersions,assignee,project,issuelinks,subtasks,updated';

export const SHIPGATE_TWG_QUERY = `
query ShipGateLinkedWork($id: ID!) {
  pullRequests: jiraWorkItemLinkedExternalPullRequests(id: $id) {
    edges {
      node {
        id
        title
        url
        status
        lastUpdated
        displayName
        repository { name }
      }
    }
  }
  deployments: jiraWorkItemLinkedExternalDeployments(id: $id) {
    edges {
      node {
        id
        displayName
        url
        state
        lastUpdated
        environment { name }
        pipeline { displayName }
        commit { displayName }
      }
    }
  }
}
`;

export interface PageEnvelope {
  page: Record<string, unknown>;
  labels: string[];
}

export interface RawBundle {
  source: DataSource;
  issueKey: string;
  warnings: string[];
  issue: Record<string, unknown> | null;
  remoteLinks: Record<string, unknown>[];
  incidents: Record<string, unknown>[];
  pages: PageEnvelope[];
  teamworkGraph: Record<string, unknown> | null;
}

export interface ProductApi {
  getIssue(issueKey: string): Promise<unknown>;
  getRemoteLinks(issueKey: string): Promise<unknown>;
  searchJira(jql: string): Promise<unknown>;
  searchConfluence(cql: string): Promise<unknown>;
  getPage(pageId: string): Promise<unknown>;
  getPageLabels(pageId: string): Promise<unknown>;
  teamworkGraph(query: string, variables: Record<string, unknown>): Promise<unknown>;
}

export interface ShipGateClient {
  loadIssueBundle(issueKey: string, opts?: { cloudId?: string; runbookPageId?: string }): Promise<RawBundle>;
  searchReleaseIssues(projectKey: string): Promise<{ key: string; summary: string }[]>;
}

export interface ResponseLike {
  status?: number;
  ok?: boolean;
  json: () => Promise<unknown>;
}

const ACCEPT = { Accept: 'application/json', 'Content-Type': 'application/json' };

export function docCql(issueKey: string, pageId?: string): string {
  const key = assertIssueKey(issueKey);
  const base = `type = page AND text ~ "${key}" AND (label = "runbook" OR label = "adr")`;
  if (!pageId) return base;
  return `${base} AND id = ${assertPageId(pageId)}`;
}

export function catalogCql(projectKey: string): string {
  const key = assertProjectKey(projectKey);
  return `type = page AND label = "service-catalog" AND space = "${key}"`;
}

export function incidentJql(projectKey: string): string {
  return `project = ${assertProjectKey(projectKey)} AND issuetype = Incident ORDER BY updated DESC`;
}

export function releaseJql(projectKey: string): string {
  return `project = ${assertProjectKey(projectKey)} AND fixVersion is not EMPTY AND statusCategory != Done AND issuetype not in (Incident, Sub-task) ORDER BY key ASC`;
}

export function createClient(api: ProductApi): ShipGateClient {
  return {
    async loadIssueBundle(issueKey, opts = {}) {
      const key = assertIssueKey(issueKey);
      const warnings: string[] = [];
      let issueBody: unknown;
      try {
        issueBody = await api.getIssue(key);
      } catch (error) {
        if (error instanceof ShipGateError && error.code === 'HTTP_404') {
          return emptyBundle('live', key, warnings);
        }
        throw error;
      }
      const issue = asRecord(issueBody);
      if (!issue || typeof issue.key !== 'string') {
        return emptyBundle('live', key, warnings);
      }
      const projectKey = projectKeyFromIssue(key);
      const remoteLinks = await capture(warnings, 'Jira remote links', [], async () =>
        arrayOf(await api.getRemoteLinks(key)),
      );
      const incidents = await capture(warnings, 'Jira incidents', [], async () =>
        issuesFromSearch(await api.searchJira(incidentJql(projectKey))),
      );
      const pageIds = new Set<string>();
      for (const link of remoteLinks) {
        const url = str(asRecord(link.object)?.url);
        const match = url?.match(/pages\/(\d+)/);
        if (match) pageIds.add(match[1]);
      }
      const docHits = await capture(warnings, 'Confluence search', [], async () =>
        contentIds(await api.searchConfluence(docCql(key, opts.runbookPageId))),
      );
      docHits.forEach((id) => pageIds.add(id));
      const catalogIds = await capture(warnings, 'Service catalog search', [], async () => {
        const scoped = contentIds(await api.searchConfluence(catalogCql(projectKey)));
        if (scoped.length > 0) return scoped;
        return contentIds(await api.searchConfluence('type = page AND label = "service-catalog"'));
      });
      if (catalogIds[0]) pageIds.add(catalogIds[0]);

      const pages: PageEnvelope[] = [];
      for (const pageId of [...pageIds].slice(0, 8)) {
        const envelope = await capture(warnings, `Confluence page ${pageId}`, null, async () => {
          const page = asRecord(await api.getPage(pageId));
          const labels = labelNames(await api.getPageLabels(pageId));
          return page ? { page, labels } : null;
        });
        if (envelope) pages.push(envelope);
      }

      let teamworkGraph: Record<string, unknown> | null = null;
      const numericId = str(issue?.id);
      if (!opts.cloudId) {
        warnings.push('TEAMWORK_GRAPH_SKIPPED: cloud id was not available, so pull requests and deployments were not queried.');
      } else if (!numericId) {
        warnings.push('TEAMWORK_GRAPH_SKIPPED: the Jira issue did not include a numeric id.');
      } else {
        teamworkGraph = await capture(warnings, 'Teamwork Graph', null, async () => {
          const body = asRecord(await api.teamworkGraph(SHIPGATE_TWG_QUERY, { id: issueAri(opts.cloudId!, numericId) }));
          const errors = body?.errors;
          if (Array.isArray(errors) && errors.length > 0) {
            warnings.push(`TEAMWORK_GRAPH_ERRORS: ${errors.length} GraphQL error(s). Unreadable objects are omitted rather than invented.`);
          }
          return body;
        });
      }

      return {
        source: 'live',
        issueKey: key,
        warnings,
        issue: issue ?? null,
        remoteLinks,
        incidents,
        pages,
        teamworkGraph,
      };
    },
    async searchReleaseIssues(projectKey) {
      const body = await api.searchJira(releaseJql(projectKey));
      return issuesFromSearch(body).map((issue) => ({
        key: str(issue.key) ?? '',
        summary: str(asRecord(issue.fields)?.summary) ?? '',
      })).filter((issue) => issue.key);
    },
  };
}

/**
 * Forge runtime adapter. Jira and Confluence are user-scoped (security gate point 2).
 * Teamwork Graph is user-scoped — see the file header.
 */
export async function createForgeShipGateClient(): Promise<ShipGateClient> {
  const { default: api, route } = await import('@forge/api');
  const product: ProductApi = {
    async getIssue(issueKey) {
      const key = assertIssueKey(issueKey);
      const response = await api.asUser().requestJira(
        route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`,
        { headers: { Accept: 'application/json' } },
      );
      return readBody(response);
    },
    async getRemoteLinks(issueKey) {
      const key = assertIssueKey(issueKey);
      const response = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/remotelink`, {
        headers: { Accept: 'application/json' },
      });
      return readBody(response);
    },
    async searchJira(jql) {
      const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: ACCEPT,
        body: JSON.stringify({ jql, maxResults: 20, fields: ['summary', 'status', 'issuetype', 'priority', 'labels', 'components', 'fixVersions', 'updated'] }),
      });
      return readBody(response);
    },
    async searchConfluence(cql) {
      const response = await api.asUser().requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=10`, {
        headers: { Accept: 'application/json' },
      });
      return readBody(response);
    },
    async getPage(pageId) {
      const id = assertPageId(pageId);
      const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=storage`, {
        headers: { Accept: 'application/json' },
      });
      return readBody(response);
    },
    async getPageLabels(pageId) {
      const id = assertPageId(pageId);
      const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${id}/labels`, {
        headers: { Accept: 'application/json' },
      });
      return readBody(response);
    },
    async teamworkGraph(query, variables) {
      const response = await api.asUser().requestTeamworkGraph(query, variables);
      return readBody(response);
    },
  };
  return createClient(product);
}

export async function readBody(response: unknown): Promise<unknown> {
  if (isResponseLike(response)) {
    const body = await response.json();
    if (typeof response.status === 'number' && response.status >= 400) {
      throw new ShipGateError(`HTTP_${response.status}`, `Atlassian API returned HTTP ${response.status}.`);
    }
    return body;
  }
  return response;
}

export function normalizeBundle(raw: RawBundle): ContextGraph {
  const issue = raw.issue;
  if (!issue) {
    throw new ShipGateError('ISSUE_NOT_FOUND', `Jira has no issue ${raw.issueKey}.`);
  }
  const fields = asRecord(issue.fields) ?? {};
  const key = str(issue.key) ?? raw.issueKey;
  const labels = stringList(fields.labels);
  const descriptionText = adfToText(fields.description);
  const paths = extractChangedPaths(descriptionText);
  const project = asRecord(fields.project);
  const projectKey = str(project?.key) ?? projectKeyFromIssue(key);
  const projectName = str(project?.name) ?? projectKey;
  const summary = str(fields.summary) ?? key;
  const status = asRecord(fields.status);
  const changeClass = changeClassOf(labels, summary);
  const releaseVersion = stringList(asRecordList(fields.fixVersions).map((version) => version.name))[0] ?? null;
  const componentNames = asRecordList(fields.components).map((component) => str(component.name)).filter(isString);
  const explicitServices = [
    ...componentNames,
    ...labels.filter((label) => label.startsWith('service:')).map((label) => label.slice('service:'.length)),
  ];

  const catalog = readCatalog(raw.pages);
  const warnings = [...raw.warnings];
  let services: ServiceNode[];
  let dependencies: Dependency[];
  if (catalog) {
    services = catalog.services;
    dependencies = catalog.dependencies;
  } else {
    warnings.push('SERVICE_CATALOG_MISSING: no Confluence page labeled service-catalog was found. Blast radius is limited to components on the issue.');
    services = [...new Set(explicitServices)].map((name) => ({
      id: `service:${name}`,
      name,
      criticality: tierFromLabels(labels),
      owner: null,
    }));
    dependencies = [];
  }

  const changedServiceIds = [...new Set(explicitServices.filter((name) => services.some((service) => service.name === name)))];
  const runbook = pickRunbook(raw.pages, key);
  const adr = pickAdr(raw.pages, key);
  const pullRequests = readPullRequests(raw.teamworkGraph);
  const deployments = readDeployments(raw.teamworkGraph);
  const incidents = readIncidents(raw.incidents);
  const blockers = readBlockers(fields);
  const assignee = str(asRecord(fields.assignee)?.displayName);
  const people = peopleFor(services, assignee, changedServiceIds);

  const depthServices = new Set<string>(changedServiceIds);
  const walking = [...changedServiceIds];
  for (let depth = 0; depth < 3; depth += 1) {
    const next: string[] = [];
    for (const name of walking) {
      for (const edge of dependencies) {
        if (edge.to === name && !depthServices.has(edge.from)) {
          depthServices.add(edge.from);
          next.push(edge.from);
        }
      }
    }
    walking.splice(0, walking.length, ...next);
  }

  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const issueId = `issue:${key}`;
  nodes.push({
    id: issueId,
    kind: 'issue',
    title: key,
    subtitle: summary,
    status: str(status?.name) ?? 'Unknown',
    url: browseUrl(key),
    criticality: null,
    meta: { changeClass, releaseVersion },
  });

  for (const service of services.filter((item) => depthServices.has(item.name))) {
    nodes.push({
      id: service.id,
      kind: 'service',
      title: service.name,
      subtitle: service.owner ? `${service.criticality} · ${service.owner}` : service.criticality,
      status: changedServiceIds.includes(service.name) ? 'changed' : 'downstream',
      url: null,
      criticality: service.criticality,
      meta: { owner: service.owner },
    });
    if (changedServiceIds.includes(service.name)) {
      edges.push(edge(`changes:${service.name}`, issueId, service.id, 'changes', 'Issue component or service label'));
    }
  }
  for (const dependency of dependencies) {
    if (depthServices.has(dependency.from) && depthServices.has(dependency.to)) {
      edges.push(
        edge(
          `depends:${dependency.from}:${dependency.to}`,
          `service:${dependency.from}`,
          `service:${dependency.to}`,
          'depends_on',
          `${dependency.from} depends on ${dependency.to}`,
        ),
      );
    }
  }

  if (runbook) {
    nodes.push({
      id: `page:${runbook.pageId}`,
      kind: 'runbook',
      title: runbook.title,
      subtitle: runbook.appliesToVersion ? `Applies to ${runbook.appliesToVersion}` : 'Version not stated',
      status: runbook.updatedAt ?? 'undated',
      url: runbook.url,
      criticality: null,
      meta: { appliesToVersion: runbook.appliesToVersion },
    });
    edges.push(edge(`docs:${runbook.pageId}`, `page:${runbook.pageId}`, issueId, 'documents', 'Runbook linked to the issue'));
  }
  if (adr) {
    nodes.push({
      id: `page:${adr.pageId}`,
      kind: 'adr',
      title: adr.title,
      subtitle: adr.status,
      status: adr.appliesToVersion ?? 'unversioned',
      url: adr.url,
      criticality: null,
      meta: { adrStatus: adr.status },
    });
    edges.push(edge(`adr:${adr.pageId}`, `page:${adr.pageId}`, issueId, 'documents', 'ADR linked to the issue'));
  }
  for (const pull of pullRequests) {
    nodes.push({
      id: pull.id,
      kind: 'pull_request',
      title: pull.title,
      subtitle: pull.repository ?? 'repository',
      status: pull.status,
      url: pull.url,
      criticality: null,
      meta: {},
    });
    edges.push(edge(`pr:${pull.id}`, pull.id, issueId, 'implemented_by', 'Teamwork Graph linked pull request'));
  }
  for (const deploy of deployments) {
    nodes.push({
      id: deploy.id,
      kind: 'deployment',
      title: `${deploy.service ?? 'service'} ${deploy.version ?? ''}`.trim(),
      subtitle: deploy.environment,
      status: deploy.state,
      url: deploy.url,
      criticality: null,
      meta: { version: deploy.version },
    });
    if (deploy.service && depthServices.has(deploy.service)) {
      edges.push(edge(`deploy:${deploy.id}`, deploy.id, `service:${deploy.service}`, 'deployed', 'Deployment of the changed service'));
    }
  }
  for (const incident of incidents) {
    const relevant = incident.services.some((service) => depthServices.has(service));
    if (!relevant) continue;
    nodes.push({
      id: `issue:${incident.key}`,
      kind: 'incident',
      title: incident.key,
      subtitle: incident.summary,
      status: incident.active ? incident.severity : `closed ${incident.severity}`,
      url: incident.url,
      criticality: null,
      meta: { active: incident.active, severity: incident.severity },
    });
    for (const service of incident.services.filter((name) => depthServices.has(name))) {
      edges.push(edge(`inc:${incident.key}:${service}`, `issue:${incident.key}`, `service:${service}`, 'incident_on', 'Incident component'));
    }
  }
  for (const blocker of blockers) {
    nodes.push({
      id: `issue:${blocker.key}`,
      kind: 'blocker',
      title: blocker.key,
      subtitle: blocker.summary,
      status: blocker.status,
      url: blocker.url,
      criticality: null,
      meta: { priority: blocker.priority },
    });
    edges.push(edge(`block:${blocker.key}`, issueId, `issue:${blocker.key}`, 'blocked_by', `Blocked via ${blocker.via}`));
  }
  for (const person of people) {
    nodes.push({
      id: person.id,
      kind: 'person',
      title: person.name,
      subtitle: person.role,
      status: 'owner',
      url: null,
      criticality: null,
      meta: {},
    });
  }

  const provenance = [
    { source: 'Jira issue', detail: key },
    { source: 'Confluence pages', detail: String(raw.pages.length) },
    { source: 'Teamwork Graph pull requests', detail: String(pullRequests.length) },
    { source: 'Teamwork Graph deployments', detail: String(deployments.length) },
    { source: 'Service catalog', detail: catalog ? `${services.length} services` : 'missing' },
    { source: 'Incidents scanned', detail: String(incidents.length) },
  ];

  return {
    anchor: {
      key,
      numericId: str(issue.id) ?? '',
      summary,
      status: str(status?.name) ?? 'Unknown',
      statusCategory: str(asRecord(status?.statusCategory)?.key) ?? 'indeterminate',
      issueType: str(asRecord(fields.issuetype)?.name) ?? 'Issue',
      priority: str(asRecord(fields.priority)?.name) ?? 'Unspecified',
      releaseVersion,
      changeClass,
      assignee,
      projectKey,
      projectName,
      paths,
      labels,
      url: browseUrl(key),
    },
    services,
    dependencies,
    changedServiceIds,
    runbook,
    adr,
    pullRequests,
    deployments,
    incidents,
    blockers,
    people,
    nodes,
    edges,
    warnings,
    provenance,
    dataSource: raw.source,
  };
}

export function changeClassOf(labels: string[], summary: string): ChangeClass {
  const labeled = labels.find((label) => label.startsWith('change:'));
  const known: ChangeClass[] = ['auth', 'migration', 'payments', 'observability', 'hotfix', 'other'];
  if (labeled) {
    const value = labeled.slice('change:'.length) as ChangeClass;
    if (known.includes(value)) return value;
  }
  const text = summary.toLowerCase();
  if (/auth|token|credential|signer/.test(text)) return 'auth';
  if (/migrat|schema|partition/.test(text)) return 'migration';
  if (/payment|charge|billing|capture/.test(text)) return 'payments';
  if (/retry|trace|metric|observ/.test(text)) return 'observability';
  return 'other';
}

function readCatalog(pages: PageEnvelope[]): { services: ServiceNode[]; dependencies: Dependency[] } | null {
  const catalog = pages.find((item) => item.labels.includes('service-catalog'));
  if (!catalog) return null;
  const html = pageHtml(catalog.page);
  const rows = parseHtmlTable(html);
  const services: ServiceNode[] = [];
  const dependencies: Dependency[] = [];
  for (const row of rows) {
    const [name, tierCell, owner, depends] = row;
    if (!name || name.toLowerCase() === 'service') continue;
    const criticality = normalizeTier(tierCell);
    services.push({
      id: `service:${name}`,
      name,
      criticality,
      owner: owner || null,
    });
    for (const target of (depends ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
      dependencies.push({ from: name, to: target, relation: 'depends_on' });
    }
  }
  return services.length > 0 ? { services, dependencies } : null;
}

function emptyBundle(source: DataSource, issueKey: string, warnings: string[]): RawBundle {
  return {
    source,
    issueKey,
    warnings,
    issue: null,
    remoteLinks: [],
    incidents: [],
    pages: [],
    teamworkGraph: null,
  };
}

function pageHtml(page: Record<string, unknown>): string {
  const storage = asRecord(asRecord(page.body)?.storage);
  return str(storage?.value) ?? '';
}

function pickRunbook(pages: PageEnvelope[], issueKey: string): RunbookDoc | null {
  const runbooks = pages.filter((item) => item.labels.includes('runbook'));
  const page = runbooks.find((item) => plainPage(item).includes(issueKey)) ?? runbooks[0];
  if (!page) return null;
  const html = pageHtml(page.page);
  const sections = parseHtmlSections(html);
  const plain = sections.map((section) => `${section.heading}\n${section.body}`).join('\n');
  const id = str(page.page.id) ?? '0';
  return {
    pageId: id,
    title: str(page.page.title) ?? 'Runbook',
    url: pageUrl(page.page, id),
    appliesToVersion: extractAppliesTo(plain),
    updatedAt: str(asRecord(page.page.version)?.createdAt),
    sections,
    scopeText: sectionByHeading(sections, 'Scope')?.body ?? '',
    rollbackText: sectionByHeading(sections, 'Rollback')?.body ?? '',
    rollbackTestText: sectionByHeading(sections, 'Rollback test evidence')?.body ?? '',
    plainText: plain,
  };
}

function pickAdr(pages: PageEnvelope[], issueKey: string): AdrDoc | null {
  const adrs = pages.filter((item) => item.labels.includes('adr') || /^ADR-/i.test(str(item.page.title) ?? ''));
  const page = adrs.find((item) => plainPage(item).includes(issueKey)) ?? adrs[0];
  if (!page) return null;
  const html = pageHtml(page.page);
  const plain = parseHtmlSections(html).map((section) => section.body).join('\n') || stripLoose(html);
  const status = page.labels.includes('adr-accepted') || /status:\s*accepted/i.test(plain)
    ? 'accepted'
    : page.labels.includes('adr-proposed') || /status:\s*proposed/i.test(plain)
      ? 'proposed'
      : 'unknown';
  const id = str(page.page.id) ?? '0';
  return {
    pageId: id,
    title: str(page.page.title) ?? 'ADR',
    url: pageUrl(page.page, id),
    status,
    appliesToVersion: extractAppliesTo(plain),
    updatedAt: str(asRecord(page.page.version)?.createdAt),
  };
}

function readPullRequests(root: Record<string, unknown> | null): PullRequestNode[] {
  return connectionNodes(root, 'pullRequests').map((node, index) => {
    const repository = str(asRecord(node.repository)?.name);
    const id = str(node.id) ?? `pr:${index}`;
    return {
      id,
      title: str(node.title) ?? str(node.displayName) ?? 'Pull request',
      url: str(node.url),
      status: str(node.status) ?? str(node.state) ?? 'UNKNOWN',
      repository,
      updatedAt: str(node.lastUpdated) ?? str(node.updatedAt),
    };
  });
}

function readDeployments(root: Record<string, unknown> | null): DeploymentNode[] {
  return connectionNodes(root, 'deployments').map((node, index) => {
    const display = str(node.displayName) ?? '';
    const version = str(asRecord(node.commit)?.displayName) ?? (display.match(/v?\d+\.\d+\.\d+(?:-[\w.]+)?/)?.[0] ?? null);
    const service = str(asRecord(node.pipeline)?.displayName) ?? display.split(' ')[0] ?? null;
    return {
      id: str(node.id) ?? `deployment:${index}`,
      service,
      environment: str(asRecord(node.environment)?.name) ?? str(node.environment) ?? 'unknown',
      state: str(node.state) ?? str(node.status) ?? 'unknown',
      version,
      url: str(node.url),
      updatedAt: str(node.lastUpdated) ?? str(node.updatedAt),
    };
  });
}

function readIncidents(issues: Record<string, unknown>[]): IncidentNode[] {
  return issues.map((issue) => {
    const fields = asRecord(issue.fields) ?? {};
    const labels = stringList(fields.labels);
    const components = asRecordList(fields.components).map((component) => str(component.name)).filter(isString);
    const fromLabels = labels.filter((label) => label.startsWith('service:')).map((label) => label.slice('service:'.length));
    const severity = labels.includes('sev1') ? 'sev1' : labels.includes('sev2') ? 'sev2' : labels.includes('sev3') ? 'sev3' : 'unknown';
    const category = str(asRecord(asRecord(fields.status)?.statusCategory)?.key);
    const key = str(issue.key) ?? 'INC-0';
    return {
      key,
      summary: str(fields.summary) ?? key,
      severity,
      active: category !== 'done',
      status: str(asRecord(fields.status)?.name) ?? 'Unknown',
      services: [...new Set([...components, ...fromLabels])],
      url: browseUrl(key),
      updatedAt: str(fields.updated),
    };
  });
}

function readBlockers(fields: Record<string, unknown>) {
  const blockers = [];
  for (const link of asRecordList(fields.issuelinks)) {
    const inward = asRecord(link.inwardIssue);
    if (!inward) continue;
    const inwardFields = asRecord(inward.fields) ?? {};
    const category = str(asRecord(asRecord(inwardFields.status)?.statusCategory)?.key);
    if (category === 'done') continue;
    const key = str(inward.key);
    if (!key) continue;
    blockers.push({
      key,
      summary: str(inwardFields.summary) ?? key,
      status: str(asRecord(inwardFields.status)?.name) ?? 'Open',
      priority: str(asRecord(inwardFields.priority)?.name) ?? 'Unspecified',
      url: browseUrl(key),
      via: 'link' as const,
    });
  }
  for (const sub of asRecordList(fields.subtasks)) {
    const subFields = asRecord(sub.fields) ?? {};
    const labels = stringList(subFields.labels);
    const priority = str(asRecord(subFields.priority)?.name) ?? '';
    const category = str(asRecord(asRecord(subFields.status)?.statusCategory)?.key);
    const releaseBlocking = labels.includes('release-blocker') || priority === 'Highest' || priority === 'Blocker';
    if (!releaseBlocking || category === 'done') continue;
    const key = str(sub.key);
    if (!key) continue;
    blockers.push({
      key,
      summary: str(subFields.summary) ?? key,
      status: str(asRecord(subFields.status)?.name) ?? 'Open',
      priority: priority || 'Unspecified',
      url: browseUrl(key),
      via: 'subtask' as const,
    });
  }
  return blockers;
}

function peopleFor(services: ServiceNode[], assignee: string | null, changed: string[]): PersonNode[] {
  const people = new Map<string, PersonNode>();
  if (assignee) {
    people.set(assignee, { id: `person:${slug(assignee)}`, name: assignee, role: 'Assignee' });
  }
  for (const service of services) {
    if (!changed.includes(service.name) || !service.owner) continue;
    if (!people.has(service.owner)) {
      people.set(service.owner, { id: `person:${slug(service.owner)}`, name: service.owner, role: `${service.name} owner` });
    }
  }
  return [...people.values()];
}

function connectionNodes(root: Record<string, unknown> | null, field: string): Record<string, unknown>[] {
  const data = asRecord(root?.data) ?? root;
  const connection = asRecord(data?.[field]);
  return asRecordList(connection?.edges)
    .map((edge) => asRecord(edge.node))
    .filter((node): node is Record<string, unknown> => node !== null);
}

function issuesFromSearch(body: unknown): Record<string, unknown>[] {
  const record = asRecord(body);
  return asRecordList(record?.issues ?? record?.values ?? body);
}

function contentIds(body: unknown): string[] {
  const results = asRecordList(asRecord(body)?.results ?? body);
  const ids: string[] = [];
  for (const result of results) {
    const content = asRecord(result.content) ?? result;
    const id = str(content.id);
    if (id) ids.push(id);
  }
  return ids;
}

function labelNames(body: unknown): string[] {
  const results = asRecordList(asRecord(body)?.results ?? body);
  return results.map((label) => str(label.name)).filter(isString);
}

function arrayOf(body: unknown): Record<string, unknown>[] {
  return asRecordList(body);
}

function plainPage(envelope: PageEnvelope): string {
  return `${str(envelope.page.title) ?? ''}\n${pageHtml(envelope.page)}`;
}

function stripLoose(html: string): string {
  return html.replace(/<[^>]+>/g, ' ');
}

function pageUrl(page: Record<string, unknown>, id: string): string | null {
  const links = asRecord(page._links);
  const base = str(links?.base);
  const webui = str(links?.webui);
  if (base && webui) return `${base}${webui}`;
  return `https://example.atlassian.net/wiki/pages/${id}`;
}

function browseUrl(key: string): string {
  return `https://example.atlassian.net/browse/${key}`;
}

function tierFromLabels(labels: string[]): Criticality {
  if (labels.includes('tier:1')) return 'tier1';
  if (labels.includes('tier:3')) return 'tier3';
  return 'tier2';
}

function normalizeTier(value: string | undefined): Criticality {
  const text = (value ?? '').toLowerCase().replace(/\s+/g, '');
  if (text.includes('3')) return 'tier3';
  if (text.includes('1')) return 'tier1';
  return 'tier2';
}

function edge(id: string, from: string, to: string, relation: EdgeRelation, reason: string): GraphEdge {
  return { id, from, to, relation, reason };
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

async function capture<T>(warnings: string[], label: string, fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'request failed';
    warnings.push(`${label}: ${message}`);
    return fallback;
  }
}

function isResponseLike(value: unknown): value is ResponseLike {
  return Boolean(value && typeof value === 'object' && 'json' in value && typeof (value as ResponseLike).json === 'function');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asRecordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isString);
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function isString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}
