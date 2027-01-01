import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { state, response, reset } from './runtime-helpers.js';
import { runScan } from '../../src/sentinel/lib/engine.js';
import { createMemoryStore } from '../../src/sentinel/lib/store.js';

const { createJiraClient } = await import('../../src/sentinel/runtime/jira.js');
beforeEach(reset);

function issue(key, project = key.split('-')[0]) {
  return {
    id: key,
    key,
    fields: {
      project: { key: project },
      summary: 'summary ' + key,
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      updated: '2026-11-01T00:00:00.000Z',
      created: '2026-10-01T00:00:00.000Z',
      issuelinks: [],
    },
  };
}

function jira(sprint) {
  return async (url) => {
    if (url === '/rest/api/3/field') return response(200, []);
    if (url.startsWith('/rest/agile/1.0/board?')) return response(200, { values: sprint ? [{ id: 1, type: 'scrum' }] : [] });
    if (url.startsWith('/rest/agile/1.0/board/1/sprint')) return response(200, { values: [{ id: 7, name: 'Shared sprint' }] });
    const mixed = [issue('PROJ-1'), issue('SECRET-1'), issue('PROJ2-1'), issue('PROJ-3', 'SECRET'), { fields: {} }];
    if (url.startsWith('/rest/agile/1.0/sprint/7/issue')) {
      const start = Number(new URL('https://jira.example' + url).searchParams.get('startAt'));
      if (start === 0) return response(200, { issues: mixed, total: mixed.length + 1 });
      return response(200, { issues: [issue('PROJ-2')], total: mixed.length + 1 });
    }
    if (url === '/rest/api/3/search/jql') return response(200, { issues: mixed, isLast: true });
    return response(404, {});
  };
}

for (const sprint of [true, false]) {
  test((sprint ? 'sprint' : 'backlog') + ' loads only issues from the requested project', async () => {
    state.user = jira(sprint);
    const loaded = await createJiraClient({ preferUser: true }).loadProject('PROJ');
    assert.deepEqual(loaded.issues.map((item) => item.key), sprint ? ['PROJ-1', 'PROJ-2'] : ['PROJ-1']);
    if (sprint) {
      const calls = state.calls.filter((c) => c.url.includes('/sprint/7/issue'));
      assert.equal(calls.length, 2);
      const query = new URL('https://jira.example' + calls[0].url).searchParams;
      assert.equal(query.get('jql'), 'project = PROJ');
      assert.ok(query.get('fields').split(',').includes('project'));
    }
  });
}

test('a scan drops other projects before detecting risks or sending data to the model', async () => {
  const store = createMemoryStore();
  let modelBody = '';
  const deps = {
    store,
    env: { XAI_API_KEY: 'test-key' },
    grokRetries: 0,
    fetchImpl: async (_url, options) => {
      modelBody += options.body;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"risks":[]}' } }] }) };
    },
    jira: { loadProject: async (projectKey) => ({ projectKey, sprint: null, issues: [issue('PROJ-1'), issue('SECRET-1')] }) },
  };
  const result = await runScan({ projectKey: 'PROJ', deps, now: '2026-11-13T18:00:00.000Z', force: true });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.snapshot.issues.map((item) => item.key), ['PROJ-1']);
  assert.doesNotMatch(JSON.stringify(await store.getSnapshot('PROJ')), /SECRET-1/);
  assert.doesNotMatch(JSON.stringify(await store.listProposals('PROJ')), /SECRET-1/);
  assert.ok(modelBody.length > 0);
  assert.doesNotMatch(modelBody, /SECRET-1/);
  assert.equal((await store.getBaselines('PROJ'))['SECRET-1'], undefined);
});
