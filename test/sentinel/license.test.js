import assert from 'node:assert/strict';
import { mock, test, beforeEach } from 'node:test';

const kv = new Map();
const state = {
  users: {},
  permissionCalls: [],
};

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

function permissionsFor(accountId) {
  const user = state.users[accountId] || {};
  const out = {};
  for (const name of ['ADMINISTER', 'ADMINISTER_PROJECTS', 'BROWSE_PROJECTS']) {
    const have = name === 'ADMINISTER' ? Boolean(user.globalAdmin)
      : name === 'ADMINISTER_PROJECTS' ? Boolean(user.projectAdmin)
      : Boolean(user.browse);
    out[name] = { havePermission: have };
  }
  return out;
}

let currentUser = null;
const apiMock = {
  asUser: () => ({
    requestJira: async (url) => {
      const text = String(url);
      state.permissionCalls.push(text);
      if (text.includes('/mypermissions')) return jsonResponse(200, { permissions: permissionsFor(currentUser) });
      return jsonResponse(404, {});
    },
    requestConfluence: async () => jsonResponse(404, {}),
  }),
  asApp: () => ({
    requestJira: async () => jsonResponse(404, {}),
    requestConfluence: async () => jsonResponse(404, {}),
  }),
  fetch: async () => jsonResponse(500, {}),
  route: (strings, ...values) => String.raw({ raw: strings }, ...values.map(String)),
};
if (NODE_24_MOCKS) mock.module('@forge/api', { exports: { default: apiMock } });
else mock.module('@forge/api', { defaultExport: apiMock, namedExports: { route: apiMock.route } });

const app = await import('../../src/sentinel/index.js');

const ACTIVE = { active: true, type: 'COMMERCIAL' };
const TRIAL = { active: true, isEvaluation: true };
const INACTIVE = { active: false };

async function call(functionKey, payload, accountId, license) {
  currentUser = accountId;
  const context = { principal: { accountId }, accountId };
  if (license !== undefined) context.license = license;
  try {
    const value = await app.handler({ call: { functionKey, payload } }, context);
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

beforeEach(() => {
  kv.clear();
  state.permissionCalls = [];
  state.users = {
    admin: { globalAdmin: true, browse: true, projectAdmin: false },
    member: { browse: true, projectAdmin: false },
    outsider: { browse: false },
  };
  kv.set('config', { projects: ['PROJ'], spaceKey: 'TEAM', thresholds: {} });
});

test('license: inactive license blocks every Sprint Sentinel resolver with a clear message', async () => {
  for (const key of ['getProjectView', 'getIssueView', 'getConfluenceView', 'scanNow', 'setWatch', 'saveSettings', 'decide', 'writeDigest']) {
    const r = await call(key, { projectKey: 'PROJ', issueKey: 'PROJ-1' }, 'admin', INACTIVE);
    assert.equal(r.ok, false, key);
    assert.match(r.error, /not licensed/i, key);
  }
  assert.equal(kv.get('config').spaceKey, 'TEAM');
});

test('license: inactive license blocks Rovo and MCP actions', async () => {
  const ctx = { accountId: 'admin', license: INACTIVE };
  const results = await Promise.all([
    app.actionScanProject({ projectKey: 'PROJ' }, ctx),
    app.actionExplainIssue({ issueKey: 'PROJ-1' }, ctx),
    app.actionListPending({ projectKey: 'PROJ' }, ctx),
    app.actionProjectHealth({ projectKey: 'PROJ' }, ctx),
    app.actionGraphContext({ projectKey: 'PROJ' }, ctx),
    app.actionProposeFix({ projectKey: 'PROJ', riskId: 'x' }, ctx),
    app.actionApproveFix({ projectKey: 'PROJ', proposalId: 'p', confirm: true }, ctx),
    app.actionDismissFix({ projectKey: 'PROJ', proposalId: 'p', confirm: true }, ctx),
    app.actionWriteDigest({ confirm: true }, ctx),
  ]);
  for (const r of results) {
    assert.equal(r.licensed, false);
    assert.match(r.error, /not licensed/i);
  }
});

test('license: a client-sent license flag does not unlock an inactive license', async () => {
  const r = await call('getProjectView', { projectKey: 'PROJ', license: ACTIVE, licensed: true }, 'member', INACTIVE);
  assert.equal(r.ok, false);
  assert.match(r.error, /not licensed/i);
});

test('license: active and trial licenses serve the project view; a missing license is refused', async () => {
  delete process.env.LICENSE_DEV_OVERRIDE;
  for (const license of [ACTIVE, TRIAL]) {
    const r = await call('getProjectView', { projectKey: 'PROJ' }, 'member', license);
    assert.equal(r.ok, true, JSON.stringify(license));
  }
  for (const license of [undefined, null, false, 'inactive']) {
    const r = await call('getProjectView', { projectKey: 'PROJ' }, 'member', license);
    assert.equal(r.ok, false, JSON.stringify(license));
    assert.match(r.error, /not licensed/i);
  }
});

test('license: LICENSE_DEV_OVERRIDE=1 unlocks a missing license in development and staging only', async () => {
  process.env.LICENSE_DEV_OVERRIDE = '1';
  const previous = globalThis.__forge_runtime__;
  try {
    for (const environment of ['DEVELOPMENT', 'STAGING', 'PRODUCTION', undefined]) {
      globalThis.__forge_runtime__ = { appContext: { environmentType: environment } };
      const r = await call('getProjectView', { projectKey: 'PROJ', environmentType: 'DEVELOPMENT' }, 'member', undefined);
      assert.equal(r.ok, environment === 'DEVELOPMENT' || environment === 'STAGING', String(environment));
      const inactive = await call('getProjectView', { projectKey: 'PROJ' }, 'member', INACTIVE);
      assert.equal(inactive.ok, false);
    }
    delete globalThis.__forge_runtime__;
    assert.equal((await call('getProjectView', { projectKey: 'PROJ' }, 'member', undefined)).ok, false);
  } finally {
    delete process.env.LICENSE_DEV_OVERRIDE;
    if (previous === undefined) delete globalThis.__forge_runtime__;
    else globalThis.__forge_runtime__ = previous;
  }
});

test('license: getLicenseStatus reports inactive, trial, and development states', async () => {
  assert.equal((await call('getLicenseStatus', {}, 'member', INACTIVE)).value.license.state, 'inactive');
  assert.equal((await call('getLicenseStatus', {}, 'member', TRIAL)).value.license.state, 'trial');
  delete process.env.LICENSE_DEV_OVERRIDE;
  assert.equal((await call('getLicenseStatus', {}, 'member', undefined)).value.license.state, 'missing');
});

test('license: the license check does not bypass the browse check', async () => {
  const r = await call('getProjectView', { projectKey: 'PROJ' }, 'outsider', ACTIVE);
  assert.equal(r.ok, false);
  assert.match(r.error, /browse|access|permission/i);
});

test('license: the license check does not bypass the admin check', async () => {
  const r = await call('saveSettings', { spaceKey: 'EVIL', projectKey: 'PROJ' }, 'member', ACTIVE);
  assert.equal(r.ok, false);
  assert.match(r.error, /admin/i);
  assert.equal(kv.get('config').spaceKey, 'TEAM');
});

test('license: scheduled scans skip when the license is inactive', async () => {
  await app.scheduledScan({}, { license: INACTIVE });
  assert.equal(kv.has('status'), false);
});
