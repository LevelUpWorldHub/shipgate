import assert from 'node:assert/strict';
import { mock, test, beforeEach } from 'node:test';

const kv = new Map();
let currentUser = null;
let state;

const json = (status, body) => ({
  status, ok: status >= 200 && status < 300,
  json: async () => body, text: async () => JSON.stringify(body),
});
const clone = (value) => JSON.parse(JSON.stringify(value));

function register(name, value) {
  const mocked = { defaultExport: value, namedExports: value.route ? { route: value.route } : value };
  if (Number(process.versions.node.split('.')[0]) >= 24) {
    const named = name === '@forge/api' ? { default: value } : value;
    mock.module(name, { exports: named });
  } else {
    mock.module(name, mocked);
  }
}

register('@forge/kvs', {
  kvs: {
    get: async (key) => kv.has(key) ? clone(kv.get(key)) : undefined,
    set: async (key, value) => { kv.set(key, clone(value)); },
    delete: async (key) => { kv.delete(key); },
  },
});
register('@forge/teamwork-graph', {
  graph: {
    setObjects: async (request) => {
      state.graphWrites.push(clone(request));
      return { success: true };
    },
  },
});

const link = (key, summary, status) => ({
  type: { name: 'Blocks', inward: 'is blocked by' },
  inwardIssue: {
    key,
    fields: {
      project: { key: key.split('-')[0] },
      summary,
      status: { name: status, statusCategory: { key: 'new' } },
    },
  },
});

function issues() {
  const now = new Date().toISOString();
  const base = (key) => ({
    key,
    fields: {
      project: { key: 'PROJ' },
      summary: 'Local work ' + key,
      status: { name: 'To Do', statusCategory: { key: 'new' } },
      updated: now,
      created: now,
      issuelinks: [],
    },
  });
  const first = base('PROJ-1');
  first.fields.issuelinks = [
    link('SECRET-1', 'PRIVATE_FINANCE_SUMMARY', 'Confidential Finance Hold'),
    link('SECRET-2', 'PRIVATE_SECOND_SUMMARY', 'Confidential Finance Hold'),
    link('PROJ-2', 'Local blocker summary', 'Local status'),
  ];
  const third = base('PROJ-3');
  third.fields.issuelinks = [link('SECRET-1', 'PRIVATE_FINANCE_SUMMARY', 'Confidential Finance Hold')];
  return [first, base('PROJ-2'), third];
}

function client(principal) {
  const user = () => state.users[currentUser] || {};
  return {
    async requestJira(url, options = {}) {
      const u = String(url);
      state.calls.push({ principal, user: currentUser, url: u, options });
      if (u === '/rest/api/3/permissions/check') {
        const body = JSON.parse(options.body);
        const account = state.users[body.accountId] || {};
        return json(200, {
          globalPermissions: account.admin && !state.adminCheckFailure ? ['ADMINISTER'] : [],
          projectPermissions: [],
        });
      }
      if (u.startsWith('/rest/api/3/user?accountId=')) {
        const accountId = u.split('accountId=')[1];
        return json(200, { accountId, active: Boolean(state.users[accountId]) });
      }
      if (u.startsWith('/rest/api/3/mypermissions')) {
        const q = new URL(u, 'https://example.invalid').searchParams;
        const project = q.get('projectKey');
        if (project === 'SECRET' && state.permissionFailure) {
          if (state.permissionFailure === 'throw') throw new Error('permission timeout');
          if (state.permissionFailure === 'malformed') return json(200, {});
          return json(503, {});
        }
        const permissions = {};
        for (const name of (q.get('permissions') || '').split(',')) {
          const me = user();
          permissions[name] = {
            havePermission: name === 'ADMINISTER' ? Boolean(me.admin)
              : name === 'BROWSE_PROJECTS' ? Boolean(me.browse?.includes(project)) : false,
          };
        }
        return json(200, { permissions });
      }
      if (u === '/rest/api/3/field') return json(200, []);
      if (u.startsWith('/rest/agile/1.0/board?')) return json(200, { values: [] });
      if (u === '/rest/api/3/search/jql') return json(200, { issues: issues(), isLast: true });
      if (u === '/rest/api/3/issue/bulkfetch') {
        if (state.bulkFailure) return json(503, {});
        const body = JSON.parse(options.body);
        const found = issues().flatMap((item) => item.fields.issuelinks.map((entry) => entry.inwardIssue));
        const unique = [...new Map(found.map((item) => [item.key, item])).values()];
        return json(200, {
          issues: unique.filter((item) => body.issueIdsOrKeys.includes(item.key)
            && user().browse?.includes(item.fields.project.key)
            && !state.hiddenIssues.includes(item.key)),
        });
      }
      if (options.method && options.method !== 'GET') {
        state.writes.push({ principal, url: u, options });
        return json(200, { id: 'w' });
      }
      return json(404, {});
    },
    async requestConfluence(url, options = {}) {
      const u = String(url);
      state.calls.push({ principal, user: currentUser, url: u, options });
      if (u.startsWith('/wiki/api/v2/spaces?')) return json(200, { results: [{ id: 'space' }] });
      if (u.startsWith('/wiki/api/v2/pages?')) return json(200, { results: [] });
      if (u === '/wiki/api/v2/pages' && options.method === 'POST') {
        state.pages.push(JSON.parse(options.body));
        return json(200, { id: '1', webUrl: 'https://example.atlassian.net/wiki/1' });
      }
      return json(404, {});
    },
  };
}

register('@forge/api', {
  asUser: (id) => {
    if (id !== undefined) throw new Error('Unexpected impersonation');
    return client('user');
  },
  asApp: () => client('app'),
  fetch: async (...args) => {
    state.modelCalls.push(args);
    return json(500, {});
  },
  route: (strings, ...values) => String.raw({ raw: strings }, ...values.map(String)),
});

const app = await import('../../src/sentinel/index.js');
const license = { active: true, type: 'COMMERCIAL' };
const ctx = (accountId) => ({ accountId, license });

async function call(functionKey, payload, accountId) {
  currentUser = accountId;
  const result = await app.handler({ call: { functionKey, payload } }, { principal: { accountId }, license });
  if (result && result.error) throw new Error(JSON.stringify(result));
  return result;
}
async function action(name, payload, accountId) {
  currentUser = accountId;
  return app[name](payload, ctx(accountId));
}

function assertPrivate(value) {
  const text = JSON.stringify(value);
  assert.doesNotMatch(text, /SECRET-1|SECRET-2|PRIVATE_FINANCE_SUMMARY|PRIVATE_SECOND_SUMMARY|Confidential Finance Hold/);
}

beforeEach(async () => {
  delete process.env.XAI_API_KEY;
  kv.clear();
  state = {
    users: {
      member: { browse: ['PROJ'] },
      dual: { browse: ['PROJ', 'SECRET'] },
      projadmin: { admin: true, browse: ['PROJ'] },
    },
    calls: [], writes: [], pages: [], graphWrites: [], modelCalls: [],
    hiddenIssues: [], permissionFailure: null, bulkFailure: false,
  };
  kv.set('config', { projects: ['PROJ'], spaceKey: 'TEAM', thresholds: {} });
  kv.set('connection', { connectionId: 'conn', name: 'test' });
  currentUser = null;
  await app.scheduledScan({}, { license });
  assert.ok(kv.get('snapshot:PROJ')?.risks?.length, JSON.stringify(kv.get('status')));
  state.calls = [];
});

test('scheduled scan stores no cross-project summary or status', () => {
  const stored = JSON.stringify({
    snapshot: kv.get('snapshot:PROJ'),
    proposals: kv.get('proposals:PROJ'),
    audit: kv.get('audit:PROJ'),
    status: kv.get('status'),
  });
  assert.doesNotMatch(stored, /PRIVATE_FINANCE_SUMMARY|PRIVATE_SECOND_SUMMARY|Confidential Finance Hold/);
  const risk = kv.get('snapshot:PROJ').risks.find((item) => item.id === 'blocked:PROJ-1');
  assert.deepEqual(risk.evidence.blockers[0], { key: 'SECRET-1', crossProject: true });
  assert.equal(risk.evidence.blockers[2].key, 'PROJ-2');
  assert.equal(risk.evidence.blockers[2].summary, 'Local blocker summary');
});

for (const view of ['getProjectView', 'getIssueView']) {
  test(view + ': a PROJ-only user gets a restricted placeholder instead of SECRET-1', async () => {
    const result = await call(view, { projectKey: 'PROJ', issueKey: 'PROJ-1' }, 'member');
    assertPrivate(result);
    const risk = result.risks.find((item) => item.id === 'blocked:PROJ-1');
    assert.ok(risk, JSON.stringify(result));
    assert.deepEqual(risk.evidence.blockers[0], { restricted: true, label: 'restricted linked issue' });
    assert.match(risk.title, /restricted linked issue/);
    assert.match(JSON.stringify(risk), /PROJ-2/);
    const checks = state.calls.filter((item) => item.url.includes('mypermissions') && item.url.includes('projectKey=SECRET'));
    assert.equal(checks.length, 1, 'one browse check per linked project and request');
    assert.equal(checks[0].principal, 'user');
    assert.equal(checks[0].user, 'member');
    assert.equal(state.calls.some((item) => item.principal === 'app'), false);
  });

  test(view + ': a user who can browse SECRET sees linked details fetched as that user', async () => {
    const result = await call(view, { projectKey: 'PROJ', issueKey: 'PROJ-1' }, 'dual');
    const risk = result.risks.find((item) => item.id === 'blocked:PROJ-1');
    assert.deepEqual(risk.evidence.blockers[0], {
      key: 'SECRET-1', status: 'Confidential Finance Hold', summary: 'PRIVATE_FINANCE_SUMMARY',
    });
    const bulk = state.calls.filter((item) => item.url === '/rest/api/3/issue/bulkfetch');
    assert.equal(bulk.length, 1);
    assert.equal(bulk[0].principal, 'user');
    assert.equal(bulk[0].user, 'dual');
    assert.deepEqual(new Set(JSON.parse(bulk[0].options.body).issueIdsOrKeys), new Set(['SECRET-1', 'SECRET-2']));
  });
}

test('permissions are rechecked on every request when access is revoked', async () => {
  const before = await call('getProjectView', { projectKey: 'PROJ' }, 'dual');
  assert.match(JSON.stringify(before), /SECRET-1/);
  state.users.dual.browse = ['PROJ'];
  assertPrivate(await call('getProjectView', { projectKey: 'PROJ' }, 'dual'));
});

for (const failure of ['503', 'throw', 'malformed']) {
  test('linked-issue permission failure (' + failure + ') redacts without using the app', async () => {
    state.permissionFailure = failure;
    assertPrivate(await call('getProjectView', { projectKey: 'PROJ' }, 'dual'));
    assert.equal(state.calls.some((item) => item.principal === 'app'), false);
  });
}

test('issue-level security and failed detail reads do not reveal linked issues', async () => {
  state.hiddenIssues = ['SECRET-1'];
  const partial = await call('getProjectView', { projectKey: 'PROJ' }, 'dual');
  assert.doesNotMatch(JSON.stringify(partial), /SECRET-1|PRIVATE_FINANCE_SUMMARY/);
  assert.match(JSON.stringify(partial), /SECRET-2/);
  state.bulkFailure = true;
  assertPrivate(await call('getProjectView', { projectKey: 'PROJ' }, 'dual'));
  assert.equal(state.calls.some((item) => item.principal === 'app'), false);
});

function installLegacy() {
  const legacy = {
    id: 'blocked:PROJ-1', type: 'blocked', severity: 'high', projectKey: 'PROJ', issueKey: 'PROJ-1',
    title: 'PROJ-1 is blocked by SECRET-1',
    evidence: { blockers: [{ key: 'SECRET-1', status: 'Confidential Finance Hold', summary: 'PRIVATE_FINANCE_SUMMARY' }] },
    explanation: 'Waiting for PRIVATE_FINANCE_SUMMARY, which is in Confidential Finance Hold.',
    fixSummary: 'Ask about the confidential finance work.',
    suggestedFix: { kind: 'unblock', issueKey: 'PROJ-1', blockerKeys: [], rationale: 'Contact SECRET-1 owner.' },
  };
  kv.set('snapshot:PROJ', { projectKey: 'PROJ', scannedAt: new Date().toISOString(), risks: [legacy], graph: { ok: true } });
  kv.set('proposals:PROJ', [{
    id: 'proposal:blocked:PROJ-1', riskId: legacy.id, projectKey: 'PROJ', type: 'blocked', severity: 'high',
    issueKey: 'PROJ-1', status: 'pending', title: legacy.title, explanation: legacy.explanation,
    fixSummary: legacy.fixSummary, fix: legacy.suggestedFix,
  }]);
  kv.set('audit:PROJ', [{ at: new Date().toISOString(), action: 'dismiss', outcome: 'ok', detail: legacy.title },
    { at: new Date().toISOString(), action: 'apply', outcome: 'error', detail: 'PRIVATE_FINANCE_SUMMARY failed' }]);
}

test('legacy scan data, proposals and audit entries are redacted at read time', async () => {
  installLegacy();
  assertPrivate(await call('getProjectView', { projectKey: 'PROJ' }, 'member'));
  assertPrivate(await call('getIssueView', { projectKey: 'PROJ', issueKey: 'PROJ-1' }, 'member'));
  assert.match(JSON.stringify(kv.get('snapshot:PROJ')), /PRIVATE_FINANCE_SUMMARY/, 'reading does not mutate storage');
  await app.scheduledScan({}, { license });
  const stored = JSON.stringify([kv.get('snapshot:PROJ'), kv.get('proposals:PROJ')]);
  assert.doesNotMatch(stored, /PRIVATE_FINANCE_SUMMARY|PRIVATE_SECOND_SUMMARY|Confidential Finance Hold/);
});

test('manual and scheduled digests redact cross-project links for shared readers', async () => {
  for (const legacy of [false, true]) {
    if (legacy) installLegacy();
    state.users.dual.admin = true;
    const manual = await call('writeDigest', { projectKey: 'PROJ' }, 'projadmin');
    assert.equal(manual.digestError, null);
    assertPrivate(manual);
    await app.scheduledDigest({}, { license });
    await call('writeDigest', { projectKey: 'PROJ' }, 'dual');
    const viaAction = await action('actionWriteDigest', { confirm: true, projectKey: 'PROJ' }, 'projadmin');
    assert.equal(viaAction.written, true, JSON.stringify(viaAction));
  }
  assert.equal(state.pages.length, 8);
  assert.equal(state.graphWrites.length, 8);
  for (const page of state.pages) {
    assertPrivate(page);
    assert.match(page.body.value, /restricted linked issue/);
  }
  assertPrivate(state.graphWrites);
});

test('all other user-facing Sentinel outputs redact linked issues for a PROJ-only user', async () => {
  installLegacy();
  const outputs = {};
  outputs.explain = await action('actionExplainIssue', { projectKey: 'PROJ', issueKey: 'PROJ-1' }, 'member');
  outputs.pending = await action('actionListPending', { projectKey: 'PROJ' }, 'member');
  outputs.propose = await action('actionProposeFix', { projectKey: 'PROJ', riskId: 'blocked:PROJ-1' }, 'member');
  outputs.graph = await action('actionGraphContext', { projectKey: 'PROJ' }, 'member');
  outputs.health = await action('actionProjectHealth', { projectKey: 'PROJ' }, 'member');
  outputs.confluence = await call('getConfluenceView', {}, 'member');
  for (const [name, output] of Object.entries(outputs)) {
    try { assertPrivate(output); } catch { assert.fail(name + ': ' + JSON.stringify(output)); }
  }
  assert.match(JSON.stringify(outputs.explain), /restricted linked issue/);
  assert.match(JSON.stringify(outputs.pending), /restricted linked issue/);
  assert.match(JSON.stringify(outputs.propose), /restricted linked issue/);

  const approved = await action('actionApproveFix', { confirm: true, projectKey: 'PROJ', proposalId: 'proposal:blocked:PROJ-1' }, 'member');
  assert.equal(approved.applied, true, JSON.stringify(approved));
  assertPrivate(approved);
  assert.ok(state.writes.length > 0);
  assertPrivate(state.writes);

  const scanned = await call('scanNow', { projectKey: 'PROJ' }, 'member');
  assert.equal(scanned.scanError, null);
  assertPrivate(scanned);
  assertPrivate(await action('actionScanProject', { projectKey: 'PROJ' }, 'member'));
});

for (const surface of ['decide', 'actionApproveFix']) {
  test(surface + ': approving a stored PROJ comment proposal targeting SECRET-1 is rejected', async () => {
    kv.set('proposals:PROJ', [{
      id: 'legacy-comment', riskId: 'stalled:PROJ-1', projectKey: 'PROJ', type: 'stalled',
      status: 'pending', issueKey: 'PROJ-1', title: 'PROJ-1 has not moved',
      fix: { kind: 'comment', issueKey: 'SECRET-1', text: 'Stored comment' },
    }]);
    if (surface === 'decide') {
      const result = await call('decide', { projectKey: 'PROJ', proposalId: 'legacy-comment', decision: 'approve' }, 'member');
      assert.match(result.actionError || '', /outside the proposal's project/);
      assertPrivate(result);
    } else {
      const result = await action('actionApproveFix', { confirm: true, projectKey: 'PROJ', proposalId: 'legacy-comment' }, 'member');
      assert.equal(result.applied, false);
      assert.match(result.error || '', /outside the proposal's project/);
      assertPrivate(result);
    }
    assert.deepEqual(state.writes, []);
    assert.equal(kv.get('proposals:PROJ')[0].status, 'failed');
  });
}

test('Teamwork Graph titles without a known project are not stored or returned', async () => {
  const snapshot = kv.get('snapshot:PROJ');
  snapshot.risks.push({
    id: 'overloaded:graph:u1', type: 'overloaded', severity: 'medium', projectKey: 'PROJ', issueKey: 'PROJ-2',
    title: 'A user has 12 assigned items across the teamwork graph',
    evidence: { graphAssignedCount: 12, titles: ['GRAPH_PRIVATE_TITLE'], issueKeys: ['PROJ-2'] },
    explanation: 'GRAPH_PRIVATE_TITLE', fixSummary: 'Review', suggestedFix: { kind: 'comment', issueKey: 'PROJ-2', rationale: 'Review' },
  });
  kv.set('snapshot:PROJ', snapshot);
  assert.doesNotMatch(JSON.stringify(await call('getProjectView', { projectKey: 'PROJ' }, 'member')), /GRAPH_PRIVATE_TITLE/);
});

test('scheduled and reconnection graph writes recheck the remembered admin', async () => {
  kv.set('config', { ...kv.get('config'), graphDigestAdmin: 'projadmin' });
  kv.set('status', { ...kv.get('status'), digest: { title: 'Sprint Sentinel digest — 2027-01-01', url: 'https://example.atlassian.net/wiki/1' } });

  await app.scheduledDigest({}, { license });
  await app.onConnectionChange({ action: 'CREATED', connectionId: 'conn', name: 'test' }, { license });
  assert.equal(state.graphWrites.length, 2);

  state.users.projadmin.admin = false;
  await app.scheduledDigest({}, { license });
  await app.onConnectionChange({ action: 'CREATED', connectionId: 'conn', name: 'test' }, { license });
  assert.equal(state.graphWrites.length, 2);
  assert.match(kv.get('status').digest.lastError, /current Jira admin/);
});
