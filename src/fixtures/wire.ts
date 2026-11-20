/**
 * Renders the fixture world into the JSON shapes Jira, Confluence, and
 * Teamwork Graph actually return. The normalizer is only tested through this.
 */
import type { RawBundle } from '../graph/teamworkGraph';
import {
  AS_OF,
  DEPLOYS,
  INCIDENTS,
  ISSUES,
  PAGES,
  PULLS,
  SITE,
  type IssueSpec,
  type PageSpec,
  findIssue,
} from './world';

export function buildRawBundle(issueKey: string): RawBundle {
  const issue = findIssue(issueKey);
  if (!issue || issue.issueType === 'Incident' || issue.issueType === 'Sub-task') {
    return {
      source: 'fixture',
      issueKey,
      warnings: [],
      issue: null,
      remoteLinks: [],
      incidents: INCIDENTS.map(jiraIssue),
      pages: [],
      teamworkGraph: null,
    };
  }
  const pageIds = new Set([...issue.remotePageIds, '9001']);
  return {
    source: 'fixture',
    issueKey,
    warnings: [],
    issue: jiraIssue(issue),
    remoteLinks: issue.remotePageIds.map((id) => remoteLink(id)),
    incidents: INCIDENTS.map(jiraIssue),
    pages: PAGES.filter((item) => pageIds.has(item.id)).map(pageEnvelope),
    teamworkGraph: teamworkPayload(issue.key),
  };
}

export function releaseIssueSummaries(projectKey: string): { key: string; summary: string }[] {
  return ISSUES.filter((issue) => issue.key.startsWith(`${projectKey}-`)).map((issue) => ({
    key: issue.key,
    summary: issue.summary,
  }));
}

function jiraIssue(spec: IssueSpec): Record<string, unknown> {
  const projectKey = spec.key.split('-')[0];
  return {
    id: spec.id,
    key: spec.key,
    self: `${SITE}/rest/api/3/issue/${spec.id}`,
    fields: {
      summary: spec.summary,
      description: adf(spec),
      status: { name: spec.status, statusCategory: { key: spec.statusCategory, name: spec.statusCategory } },
      issuetype: { name: spec.issueType },
      priority: { name: spec.priority },
      labels: spec.labels,
      components: spec.component ? [{ id: spec.component, name: spec.component }] : [],
      fixVersions: spec.fixVersion ? [{ name: spec.fixVersion }] : [],
      assignee: spec.assignee ? { displayName: spec.assignee, accountId: slug(spec.assignee) } : null,
      project: {
        id: projectKey === 'DATA' ? '10002' : '10001',
        key: projectKey,
        name: projectKey === 'DATA' ? 'Data Platform' : 'Payments Platform',
      },
      updated: spec.updatedAt,
      issuelinks: (spec.blockers ?? []).map((blocker) => ({
        id: `link-${blocker.key}`,
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          id: blocker.id,
          key: blocker.key,
          fields: {
            summary: blocker.summary,
            status: { name: blocker.status, statusCategory: { key: blocker.statusCategory } },
            priority: { name: blocker.priority },
            issuetype: { name: blocker.issueType },
            labels: blocker.labels,
          },
        },
      })),
      subtasks: (spec.subtasks ?? []).map((sub) => ({
        id: sub.id,
        key: sub.key,
        fields: {
          summary: sub.summary,
          status: { name: sub.status, statusCategory: { key: sub.statusCategory } },
          priority: { name: sub.priority },
          issuetype: { name: sub.issueType },
          labels: sub.labels,
        },
      })),
    },
  };
}

function adf(spec: IssueSpec): Record<string, unknown> {
  const content: Record<string, unknown>[] = [
    { type: 'paragraph', content: [{ type: 'text', text: spec.description }] },
  ];
  if (spec.paths.length > 0) {
    content.push({
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'Changed paths' }],
    });
    content.push({
      type: 'bulletList',
      content: spec.paths.map((path) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: path }] }],
      })),
    });
  }
  return { type: 'doc', version: 1, content };
}

function remoteLink(pageId: string): Record<string, unknown> {
  const page = PAGES.find((item) => item.id === pageId);
  return {
    object: {
      url: `${SITE}/wiki/spaces/PAY/pages/${pageId}`,
      title: page?.title ?? `Page ${pageId}`,
    },
  };
}

function pageEnvelope(spec: PageSpec): RawBundle['pages'][number] {
  return {
    page: {
      id: spec.id,
      status: 'current',
      title: spec.title,
      spaceId: '200',
      createdAt: spec.updatedAt,
      version: { number: 4, message: '', authorId: 'fixture', createdAt: spec.updatedAt },
      body: { storage: { representation: 'storage', value: spec.html } },
      _links: { base: `${SITE}/wiki`, webui: `/spaces/PAY/pages/${spec.id}` },
    },
    labels: spec.labels,
  };
}

function teamworkPayload(issueKey: string): Record<string, unknown> {
  const pulls = PULLS.filter((pull) => pull.issueKey === issueKey);
  const deploys = DEPLOYS.filter((deploy) => deploy.issueKey === issueKey);
  return {
    data: {
      pullRequests: {
        edges: pulls.map((pull) => ({
          node: {
            id: `ari:cloud:bitbucket::pullrequest/pay/${pull.repository}/${pull.id}`,
            title: pull.title,
            url: `https://bitbucket.org/pay/${pull.repository}/pull-requests/${pull.id}`,
            status: pull.status,
            lastUpdated: pull.updatedAt,
            repository: { name: pull.repository },
          },
        })),
      },
      deployments: {
        edges: deploys.map((deploy) => ({
          node: {
            id: `deployment:${deploy.service}:${deploy.environment}:${deploy.version}`,
            displayName: `${deploy.service} ${deploy.version}`,
            url: `https://bitbucket.org/pay/${deploy.service}/addon/pipelines/home`,
            environment: { name: deploy.environment },
            state: deploy.state,
            lastUpdated: deploy.updatedAt,
            pipeline: { displayName: deploy.service },
            commit: { displayName: deploy.version },
          },
        })),
      },
    },
    clock: AS_OF,
  };
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
