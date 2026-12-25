import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];

vi.mock('@forge/api', () => ({
  default: {
    asApp: () => ({
      requestJira: async (path: string) => {
        calls.push(`app jira ${String(path)}`);
        return { status: 500, json: async () => ({}) };
      },
      requestConfluence: async (path: string) => {
        calls.push(`app confluence ${String(path)}`);
        return { status: 500, json: async () => ({}) };
      },
    }),
    asUser: () => ({
      requestJira: async (path: string, init?: { method?: string }) => {
        calls.push(`jira ${init?.method ?? 'GET'} ${String(path)}`);
        return { status: 404, json: async () => ({ errorMessages: ['missing'] }) };
      },
      requestConfluence: async (path: string) => {
        calls.push(`confluence ${String(path)}`);
        return { status: 200, json: async () => ({ results: [] }) };
      },
      requestTeamworkGraph: async () => {
        calls.push('twg');
        return { status: 200, json: async () => ({ data: {} }) };
      },
    }),
  },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values.map((value) => String(value))),
}));

describe('forge adapter', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('requests the issue as the user and stops on 404 before Teamwork Graph', async () => {
    const { createForgeShipGateClient } = await import('../src/graph/teamworkGraph');
    const client = await createForgeShipGateClient();
    const bundle = await client.loadIssueBundle('PAY-214', { cloudId: 'cloud-1' });
    expect(bundle.issue).toBeNull();
    expect(calls.some((call) => call.includes('/rest/api/3/issue/PAY-214?fields='))).toBe(true);
    expect(calls.some((call) => call.startsWith('twg'))).toBe(false);
  });
});
