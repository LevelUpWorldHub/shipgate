import assert from 'node:assert/strict';
import { mock, test, beforeEach } from 'node:test';

// In-memory Forge storage and a scripted Jira permission service.
const kv = new Map();
const state = {
  // accountId -> { globalAdmin, browse: Set, projectAdmin: Set }
  users: {},
  permissionCalls: [],
  permissionDown: false,
};

// Node 22 spells mock.module options defaultExport/namedExports; Node 24 uses exports.
const NODE_24_MOCKS = Number(process.versions.node.split('.')[0]) >= 24;
const kvsMock = {
    kvs: {
      get: async (key) => kv.get(key),
      set: async (key, value) => { kv.set(key, JSON.parse(JSON.stringify(value))); },
      delete: async (key) => { kv.delete(key); },
    },
};
if (NODE_24_MOCKS) mock.module('@forge/kvs', { exports: kvsMock });
else mock.module('@forge/kvs', { defaultExport: kvsMock, namedExports: kvsMock });

function jsonResponse(status, body) {
  return { status, ok: status < 400, json: async () => body, text: async () => JSON.stringify(body) };
}

let currentUser = null;
function userClient() {
  return {
    requestJira: async (url) => {
      const u = String(url);
      if (u.startsWith('/rest/api/3/mypermissions')) {
        state.permissionCalls.push({ user: currentUser, url: u });
        if (state.permissionDown) return jsonResponse(503, {});
        if (state.permissionMode === 'throw') throw new Error('timeout');
        if (state.permissionMode === 'malformed') return jsonResponse(200, {});
        if (state.permissionMode === 'string') return jsonResponse(200, { permissions: { ADMINISTER: { havePermission: 'true' } } });
        const parsed = Object.fromEntries((u.split('?')[1] || '').split('&').filter(Boolean).map((pair) => pair.split('=').map(decodeURIComponent))); const q = { get: (k) => parsed[k] ?? null };
        const project = q.get('projectKey');
        const names = (q.get('permissions') || '').split(',');
        const me = state.users[currentUser] || {};
        const permissions = {};
        for (const name of names) {
          let have = false;
          if (name === 'ADMINISTER') have = Boolean(me.globalAdmin);
          if (name === 'BROWSE_PROJECTS') have = Boolean(me.globalAdmin || me.browse?.has(project));
          if (name === 'ADMINISTER_PROJECTS') have = Boolean(me.globalAdmin || me.projectAdmin?.has(project));
          permissions[name] = { havePermission: have };
        }
        return jsonResponse(200, { permissions });
      }
      return jsonResponse(404, {});
    },
    requestConfluence: async () => jsonResponse(404, {}),
  };
}
function appClient() {
  return {
    requestJira: async () => jsonResponse(404, {}),
    requestConfluence: async () => jsonResponse(404, {}),
  };
}

const apiMock = {
      asUser: () => userClient(),
      asApp: () => appClient(),
      fetch: async () => jsonResponse(500, {}),
  route: (strings, ...values) => String.raw({ raw: strings }, ...values.map(String)),
};
if (NODE_24_MOCKS) mock.module('@forge/api', { exports: { default: apiMock } });
else mock.module('@forge/api', { defaultExport: apiMock, namedExports: { route: apiMock.route } });

const app = await import('../../src/sentinel/index.js');

async function call(functionKey, payload, accountId) {
  currentUser = accountId;
  try {
    const value = await app.handler({ call: { functionKey, payload } }, { principal: { accountId }, license: { active: true, type: 'COMMERCIAL' } });
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}
async function action(name, payload, accountId) {
  currentUser = accountId;
  return app[name](payload, { accountId, license: { active: true, type: 'COMMERCIAL' } });
}

beforeEach(() => {
  kv.clear();
  state.permissionCalls = [];
  state.permissionDown = false;
  state.permissionMode = null;
  state.users = {
    admin: { globalAdmin: true, browse: new Set(['PROJ', 'SECRET']), projectAdmin: new Set() },
    projadmin: { browse: new Set(['PROJ']), projectAdmin: new Set(['PROJ']) },
    member: { browse: new Set(['PROJ']), projectAdmin: new Set() },
    outsider: { browse: new Set(['OTHER']), projectAdmin: new Set() },
  };
  kv.set('config', { projects: ['PROJ', 'SECRET'], spaceKey: 'TEAM', thresholds: {} });
  kv.set('snapshot:SECRET', { scannedAt: '2026-12-01T00:00:00.000Z', risks: [{ id: 'r1', type: 'blocked', severity: 'high', issueKey: 'SECRET-1', title: 'Secret project risk' }] });
  kv.set('snapshot:PROJ', { scannedAt: '2026-12-01T00:00:00.000Z', risks: [] });
  kv.set('proposals:SECRET', [{ id: 'p-secret', status: 'pending', issueKey: 'SECRET-1', title: 'Secret proposal' }]);
});

test('point 1: a plain member cannot change app-wide settings', async () => {
  const r = await call('saveSettings', { spaceKey: 'EVIL', projectKey: 'PROJ' }, 'member');
  assert.equal(r.ok, false);
  assert.match(r.error, /admin/i);
  assert.equal(kv.get('config').spaceKey, 'TEAM');
});

test('point 1: a plain member cannot change the watch list', async () => {
  const r = await call('setWatch', { projectKey: 'PROJ', watch: false }, 'member');
  assert.equal(r.ok, false);
  assert.deepEqual(kv.get('config').projects, ['PROJ', 'SECRET']);
});

test('point 1: scanNow by a non-admin does not add a project to the watch list', async () => {
  kv.set('config', { projects: [], spaceKey: 'TEAM', thresholds: {} });
  await call('scanNow', { projectKey: 'PROJ' }, 'member');
  assert.deepEqual(kv.get('config').projects, []);
});

test('point 1: writeDigest with a spaceKey by a non-admin does not change settings', async () => {
  await call('writeDigest', { spaceKey: 'EVIL', projectKey: 'PROJ' }, 'member');
  assert.equal(kv.get('config').spaceKey, 'TEAM');
  const a = await action('actionWriteDigest', { confirm: true, spaceKey: 'EVIL', projectKey: 'PROJ' }, 'member');
  assert.equal(a.written, false);
  assert.equal(kv.get('config').spaceKey, 'TEAM');
});

test('point 1: a project admin without global admin cannot change the digest space or thresholds', async () => {
  const before = JSON.stringify([...kv]);
  const payloads = [
    { spaceKey: 'ATTACKER', projectKey: 'PROJ', stalledInProgressDays: '1', overloadIssueCount: 2 },
    { spaceKey: 'ATTACKER', context: { jira: { projectKey: 'PROJ' } } },
    { projectKey: 'PROJ', stalledInProgressDays: 1 },
    { projectKey: 'PROJ', overloadIssueCount: 2 },
    { spaceKey: 'ATTACKER' },
  ];
  for (const payload of payloads) {
    const r = await call('saveSettings', payload, 'projadmin');
    assert.equal(r.ok, false);
    assert.match(r.error, /Jira admin/);
  }
  for (const payload of [
    { spaceKey: 'ATTACKER', projectKey: 'PROJ', confirm: true },
    { projectKey: 'PROJ', confirm: true },
    { confirm: true },
  ]) {
    const r = await call('writeDigest', payload, 'projadmin');
    assert.equal(r.ok, false);
    assert.match(r.error, /Jira admin/);
    const a = await action('actionWriteDigest', payload, 'projadmin');
    assert.equal(a.written, false);
    assert.match(a.error, /Jira admin/);
  }
  assert.equal(JSON.stringify([...kv]), before);
  assert.ok(state.permissionCalls.length > 0);
  assert.ok(state.permissionCalls.every((c) => c.user === 'projadmin' && c.url === '/rest/api/3/mypermissions?permissions=ADMINISTER'));
});

test('point 1: a global Jira admin can change app-wide settings and request a digest', async () => {
  const a = await call('saveSettings', { spaceKey: 'DOCS', projectKey: 'PROJ', stalledInProgressDays: 2, overloadIssueCount: 6 }, 'admin');
  assert.equal(a.ok, true, a.error);
  assert.equal(kv.get('config').spaceKey, 'DOCS');
  assert.equal(kv.get('config').thresholds.stalledInProgressDays, 2);
  assert.equal(kv.get('config').thresholds.overloadIssueCount, 6);
  const d = await call('writeDigest', { spaceKey: 'DIGEST', projectKey: 'PROJ' }, 'admin');
  assert.equal(d.ok, true, d.error);
  assert.equal(kv.get('config').spaceKey, 'DIGEST');
  const b = await action('actionWriteDigest', { confirm: true, spaceKey: 'WIKI', projectKey: 'PROJ' }, 'admin');
  assert.doesNotMatch(String(b.error || ''), /Jira admin/);
  assert.equal(kv.get('config').spaceKey, 'WIKI');
});

test('point 1: app-wide settings fail closed when the permission response is unexpected or throws', async () => {
  for (const mode of ['malformed', 'throw', 'string']) {
    state.permissionMode = mode;
    const r = await call('saveSettings', { spaceKey: 'EVIL', projectKey: 'PROJ' }, 'admin');
    assert.equal(r.ok, false);
    const d = await call('writeDigest', { spaceKey: 'EVIL', projectKey: 'PROJ' }, 'admin');
    assert.equal(d.ok, false);
    const a = await action('actionWriteDigest', { confirm: true, spaceKey: 'EVIL', projectKey: 'PROJ' }, 'admin');
    assert.equal(a.written, false);
    assert.equal(kv.get('config').spaceKey, 'TEAM');
  }
});

test('point 1: a project admin can setWatch only their own project', async () => {
  const off = await call('setWatch', { projectKey: 'PROJ', watch: false }, 'projadmin');
  assert.equal(off.ok, true, off.error);
  assert.deepEqual(kv.get('config').projects, ['SECRET']);
  const on = await call('setWatch', { projectKey: 'PROJ', watch: true }, 'projadmin');
  assert.equal(on.ok, true, on.error);
  assert.deepEqual([...kv.get('config').projects].sort(), ['PROJ', 'SECRET']);
  for (const payload of [
    { projectKey: 'SECRET', watch: false },
    { projectKey: 'OTHER', watch: true },
  ]) {
    const denied = await call('setWatch', payload, 'projadmin');
    assert.equal(denied.ok, false);
    assert.match(denied.error, /admin/i);
  }
  assert.deepEqual([...kv.get('config').projects].sort(), ['PROJ', 'SECRET']);
  assert.equal(kv.get('config').spaceKey, 'TEAM');
});

test('point 1: settings writes fail closed when the permission check errors', async () => {
  state.permissionDown = true;
  const r = await call('saveSettings', { spaceKey: 'EVIL', projectKey: 'PROJ' }, 'admin');
  assert.equal(r.ok, false);
  assert.equal(kv.get('config').spaceKey, 'TEAM');
});

test('point 1: anonymous calls cannot change settings', async () => {
  const r = await call('saveSettings', { spaceKey: 'EVIL', projectKey: 'PROJ' }, undefined);
  assert.equal(r.ok, false);
  assert.equal(kv.get('config').spaceKey, 'TEAM');
});

test('point 2: a user cannot read stored results of a project they cannot browse', async () => {
  const r = await call('getProjectView', { projectKey: 'SECRET' }, 'member');
  assert.equal(r.ok, false);
  assert.match(r.error, /permission/i);
  const i = await call('getIssueView', { projectKey: 'SECRET', issueKey: 'SECRET-1' }, 'member');
  assert.equal(i.ok, false);
});

test('point 2: a user can still read a project they can browse', async () => {
  const r = await call('getProjectView', { projectKey: 'PROJ' }, 'member');
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.projectKey, 'PROJ');
});

test('point 2: project lists only include projects the caller can browse', async () => {
  const r = await call('getProjectView', { projectKey: 'PROJ' }, 'member');
  assert.deepEqual(r.value.config.projects, ['PROJ']);
  currentUser = 'member';
  const c = await app.handler({ call: { functionKey: 'getConfluenceView', payload: {} } }, { principal: { accountId: 'member' }, license: { active: true, type: 'COMMERCIAL' } });
  assert.deepEqual(c.projects.map((p) => p.projectKey), ['PROJ']);
  assert.deepEqual(c.config.projects, ['PROJ']);
  const h = await action('actionProjectHealth', {}, 'member');
  assert.deepEqual(h.watched, ['PROJ']);
});

test('point 2: Rovo/MCP actions refuse projects the caller cannot browse', async () => {
  assert.match((await action('actionListPending', { projectKey: 'SECRET' }, 'member')).error, /permission/i);
  assert.match((await action('actionGraphContext', { projectKey: 'SECRET' }, 'member')).error, /permission/i);
  assert.match((await action('actionExplainIssue', { issueKey: 'SECRET-1' }, 'member')).error, /permission/i);
  assert.match((await action('actionScanProject', { projectKey: 'SECRET' }, 'member')).error, /permission/i);
  assert.match((await action('actionProposeFix', { projectKey: 'SECRET', riskId: 'r1' }, 'member')).error, /permission/i);
  const d = await action('actionDismissFix', { projectKey: 'SECRET', proposalId: 'p-secret', confirm: true }, 'member');
  assert.equal(d.dismissed, false);
  assert.match(d.error, /permission/i);
  const ap = await action('actionApproveFix', { projectKey: 'SECRET', proposalId: 'p-secret', confirm: true }, 'member');
  assert.equal(ap.applied, false);
  assert.match(ap.error, /permission/i);
  const dec = await call('decide', { projectKey: 'SECRET', proposalId: 'p-secret', decision: 'dismiss' }, 'member');
  assert.equal(dec.ok, false);
  assert.equal(kv.get('proposals:SECRET')[0].status, 'pending');
});

test('point 2: reads fail closed when the permission check errors', async () => {
  state.permissionDown = true;
  const r = await call('getProjectView', { projectKey: 'PROJ' }, 'member');
  assert.equal(r.ok, false);
});

test('point 2: permission checks run as the calling user', async () => {
  await call('getProjectView', { projectKey: 'PROJ' }, 'member');
  assert.ok(state.permissionCalls.length > 0);
  assert.ok(state.permissionCalls.every((c) => c.user === 'member'));
});

test('point 1: only a verified global admin becomes the Teamwork Graph digest reader', async () => {
  await call('saveSettings', { projectKey: 'PROJ', spaceKey: 'EVIL', graphDigestAdmin: 'projadmin' }, 'projadmin');
  assert.equal(kv.get('config').graphDigestAdmin, undefined);
  const saved = await call('saveSettings', { projectKey: 'PROJ', spaceKey: 'DOCS', graphDigestAdmin: 'projadmin' }, 'admin');
  assert.equal(saved.ok, true, saved.error);
  assert.equal(kv.get('config').graphDigestAdmin, 'admin');
  await call('setWatch', { projectKey: 'PROJ', watch: false }, 'projadmin');
  assert.equal(kv.get('config').graphDigestAdmin, 'admin');
  state.users.admin2 = { globalAdmin: true };
  await call('writeDigest', { projectKey: 'PROJ' }, 'admin2');
  assert.equal(kv.get('config').graphDigestAdmin, 'admin2');
  await action('actionWriteDigest', { confirm: true, projectKey: 'PROJ' }, 'admin');
  assert.equal(kv.get('config').graphDigestAdmin, 'admin');
});
