import { describe, expect, it } from 'vitest';
import { AS_OF } from '../src/fixtures/world';
import { buildRawBundle } from '../src/fixtures/wire';
import { assessGraph } from '../src/engine/assess';
import {
  SHIPGATE_TWG_QUERY,
  createClient,
  docCql,
  normalizeBundle,
  type ProductApi,
} from '../src/graph/teamworkGraph';

describe('live client against scripted Atlassian responses', () => {
  it('calls Jira, Confluence, and Teamwork Graph, then normalizes like the fixture', async () => {
    const raw = buildRawBundle('PAY-214');
    const calls: string[] = [];
    const api: ProductApi = {
      async getIssue(issueKey) {
        calls.push(`issue ${issueKey}`);
        return raw.issue;
      },
      async getRemoteLinks() {
        calls.push('remotelink');
        return raw.remoteLinks;
      },
      async searchJira(jql) {
        calls.push(`jql ${jql}`);
        return { issues: raw.incidents };
      },
      async searchConfluence(cql) {
        calls.push(`cql ${cql}`);
        if (cql.includes('service-catalog')) {
          return { results: [{ content: { id: '9001', type: 'page', title: 'Payments service catalog' } }] };
        }
        return {
          results: raw.pages
            .filter((page) => !page.labels.includes('service-catalog'))
            .map((page) => ({ content: { id: page.page.id, type: 'page', title: page.page.title } })),
        };
      },
      async getPage(pageId) {
        calls.push(`page ${pageId}`);
        return raw.pages.find((page) => page.page.id === pageId)?.page ?? null;
      },
      async getPageLabels(pageId) {
        calls.push(`labels ${pageId}`);
        const labels = raw.pages.find((page) => page.page.id === pageId)?.labels ?? [];
        return { results: labels.map((name) => ({ name })) };
      },
      async teamworkGraph(query, variables) {
        calls.push(`twg ${String(variables.id)}`);
        expect(query).toContain('jiraWorkItemLinkedExternalPullRequests');
        expect(query).toContain('jiraWorkItemLinkedExternalDeployments');
        expect(query).toBe(SHIPGATE_TWG_QUERY);
        return raw.teamworkGraph;
      },
    };

    const bundle = await createClient(api).loadIssueBundle('PAY-214', { cloudId: 'fixture-cloud' });
    expect(bundle.source).toBe('live');
    expect(calls).toContain('issue PAY-214');
    expect(calls.some((call) => call.startsWith('jql'))).toBe(true);
    expect(calls).toContain('page 4421');
    expect(calls).toContain('page 9001');
    expect(calls.some((call) => call.includes('ari:cloud:jira:fixture-cloud:issue/10214'))).toBe(true);

    const fromLive = assessGraph(normalizeBundle(bundle), { nowIso: AS_OF });
    const fromFixture = assessGraph(normalizeBundle(raw), { nowIso: AS_OF });
    expect(fromLive.score).toBe(fromFixture.score);
    expect(fromLive.verdict).toBe(fromFixture.verdict);
    expect(fromLive.blast.nodes.map((node) => node.serviceId)).toEqual(fromFixture.blast.nodes.map((node) => node.serviceId));
  });

  it('skips Teamwork Graph when the cloud id is missing and does not invent pull requests', async () => {
    const raw = buildRawBundle('PAY-310');
    const api: ProductApi = {
      async getIssue() {
        return raw.issue;
      },
      async getRemoteLinks() {
        return raw.remoteLinks;
      },
      async searchJira() {
        return { issues: [] };
      },
      async searchConfluence(cql) {
        if (cql.includes('service-catalog')) {
          return { results: [{ content: { id: '9001' } }] };
        }
        return { results: [] };
      },
      async getPage(pageId) {
        return raw.pages.find((page) => page.page.id === pageId)?.page ?? null;
      },
      async getPageLabels(pageId) {
        const labels = raw.pages.find((page) => page.page.id === pageId)?.labels ?? [];
        return { results: labels.map((name) => ({ name })) };
      },
      async teamworkGraph() {
        throw new Error('should not be called');
      },
    };
    const bundle = await createClient(api).loadIssueBundle('PAY-310');
    expect(bundle.teamworkGraph).toBeNull();
    expect(bundle.warnings.some((warning) => warning.startsWith('TEAMWORK_GRAPH_SKIPPED'))).toBe(true);
    expect(normalizeBundle(bundle).pullRequests).toEqual([]);
  });

  it('escapes CQL inputs by rejecting keys that are not issue keys', () => {
    expect(docCql('PAY-214')).toContain('text ~ "PAY-214"');
    expect(() => docCql('PAY-214" OR label = admin')).toThrow(/Issue key/);
  });
});
