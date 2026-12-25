import { beforeEach, describe, expect, it, vi } from 'vitest';

// Records which principal (app or user) served each Jira/Confluence read.
const calls: { principal: 'app' | 'user'; path: string }[] = [];

function jiraFor(principal: 'app' | 'user') {
  return async (path: unknown) => {
    calls.push({ principal, path: String(path) });
    return { status: 200, ok: true, json: async () => ({ key: 'PAY-214', id: '1', fields: { summary: 'x', project: { key: 'PAY' } } }) };
  };
}
function confluenceFor(principal: 'app' | 'user') {
  return async (path: unknown) => {
    calls.push({ principal, path: String(path) });
    return { status: 200, ok: true, json: async () => ({ results: [], labels: { results: [] } }) };
  };
}

vi.mock('@forge/api', () => ({
  default: {
    asApp: () => ({ requestJira: jiraFor('app'), requestConfluence: confluenceFor('app') }),
    asUser: () => ({
      requestJira: jiraFor('user'),
      requestConfluence: confluenceFor('user'),
      requestTeamworkGraph: async () => ({ status: 200, ok: true, json: async () => ({ data: {} }) }),
    }),
  },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values.map((value) => String(value))),
}));

describe('security gate point 2: user-facing reads run as the calling user', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('loads an issue bundle with the user principal only, so Jira and Confluence permissions apply', async () => {
    const { createForgeShipGateClient } = await import('../src/graph/teamworkGraph');
    const client = await createForgeShipGateClient();
    await client.loadIssueBundle('PAY-214', { cloudId: 'cloud-1', runbookPageId: '42' });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => call.principal === 'app')).toEqual([]);
  });

  it('searches release issues for the command board with the user principal only', async () => {
    const { createForgeShipGateClient } = await import('../src/graph/teamworkGraph');
    const client = await createForgeShipGateClient();
    await client.searchReleaseIssues('PAY');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => call.principal === 'app')).toEqual([]);
  });
});
