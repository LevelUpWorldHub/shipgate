import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { buildDigestDocument } from '../../src/sentinel/lib/documents.js';
import { writeDigest } from '../../src/sentinel/lib/engine.js';
import { createMemoryStore } from '../../src/sentinel/lib/store.js';

const sent = [];
let adminMode = 'granted';
const permissionChecks = [];
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
async function check(principal, url, options) {
  const u = String(url);
  permissionChecks.push({ principal, url: u, options });
  if (adminMode === 'throw') throw new Error('Jira unavailable');
  if (adminMode === '503') return json(503, {});
  if (adminMode === 'malformed') return json(200, {});
  if (u === '/rest/api/3/permissions/check') {
    return json(200, { globalPermissions: adminMode === 'revoked' ? [] : ['ADMINISTER'], projectPermissions: [] });
  }
  if (u.startsWith('/rest/api/3/user?accountId=')) {
    return json(200, { accountId: u.split('accountId=')[1], active: adminMode !== 'inactive' });
  }
  if (u === '/rest/api/3/mypermissions?permissions=ADMINISTER') {
    return json(200, { permissions: { ADMINISTER: { havePermission: adminMode !== 'revoked' } } });
  }
  return json(404, {});
}
const apiMock = {
  route: (strings, ...values) => String.raw({ raw: strings }, ...values.map(String)),
  asApp: () => ({ requestJira: (url, options) => check('app', url, options) }),
  asUser: () => ({ requestJira: (url, options) => check('user', url, options) }),
};
const graphMock = { graph: { setObjects: async (request) => { sent.push(request); return { success: true }; } } };
if (Number(process.versions.node.split('.')[0]) >= 24) {
  mock.module('@forge/api', { exports: { default: apiMock } });
  mock.module('@forge/teamwork-graph', { exports: graphMock });
} else {
  mock.module('@forge/api', { defaultExport: apiMock, namedExports: { route: apiMock.route } });
  mock.module('@forge/teamwork-graph', { defaultExport: graphMock, namedExports: graphMock });
}
const { createGraphClient } = await import('../../src/sentinel/runtime/graph.js');

test('digest documents and reconnection-style ingestion never grant workspace access', async () => {
  sent.length = 0;
  const graph = createGraphClient({ connectionId: 'conn' });
  const doc = { id: 'd', title: 'Digest', text: 'SECRET-1', url: 'https://example.atlassian.net/wiki/1', now: '2027-01-01T00:00:00.000Z' };
  assert.throws(() => buildDigestDocument(doc), /Jira admin/);
  assert.equal((await graph.ingest(doc)).skipped, true);
  assert.equal(sent.length, 0);
  assert.equal((await graph.ingest({ ...doc, readerAccountId: 'admin-1' })).ok, true);
  assert.deepEqual(sent[0].objects[0].permissions, [
    { accessControls: [{ principals: [{ type: 'USER', atlassianAccountId: 'admin-1' }] }] },
  ]);
});

test('manual and scheduled digests restrict Teamwork Graph to the recorded Jira admin', async () => {
  sent.length = 0;
  const store = createMemoryStore({ config: { spaceKey: 'TEAM', projects: ['PROJ'] } });
  const deps = {
    store,
    graph: createGraphClient({ connectionId: 'conn' }),
    confluence: { upsertDailyPage: async () => ({ id: '1', url: 'https://example.atlassian.net/wiki/1' }) },
  };
  const legacy = await writeDigest({ deps });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.graphIngest.skipped, true);
  assert.equal(sent.length, 0);

  await writeDigest({ deps, adminAccountId: 'admin-1' });
  await store.saveConfig({ ...(await store.getConfig()), graphDigestAdmin: 'admin-2' });
  await writeDigest({ deps });
  assert.deepEqual(sent.map((r) => r.objects[0].permissions[0].accessControls[0].principals), [
    [{ type: 'USER', atlassianAccountId: 'admin-1' }],
    [{ type: 'USER', atlassianAccountId: 'admin-2' }],
  ]);
  assert.equal((await store.getStatus()).digest.readerAccountId, 'admin-2');
});

test('background graph ingestion fails closed when the remembered admin is no longer verified', async () => {
  const store = createMemoryStore({ config: { spaceKey: 'TEAM', projects: ['PROJ'], graphDigestAdmin: 'admin-2' } });
  const deps = {
    store,
    graph: createGraphClient({ connectionId: 'conn' }),
    confluence: { upsertDailyPage: async () => ({ id: '1', url: 'https://example.atlassian.net/wiki/1' }) },
  };
  try {
    for (const mode of ['revoked', 'inactive', 'throw', '503', 'malformed']) {
      adminMode = mode;
      sent.length = 0;
      permissionChecks.length = 0;
      const result = await writeDigest({ deps });
      assert.equal(result.ok, true, 'the Confluence digest is still written');
      assert.equal(result.graphIngest.ok, false, mode);
      assert.equal(result.graphIngest.adminVerificationFailed, true, mode);
      assert.equal(sent.length, 0, mode);
      assert.equal((await store.getStatus()).digest.readerAccountId, null, mode);
      assert.match((await store.getStatus()).digest.lastError, /current Jira admin/, mode);
      assert.equal(permissionChecks[0].principal, 'app');
      assert.deepEqual(JSON.parse(permissionChecks[0].options.body), { accountId: 'admin-2', globalPermissions: ['ADMINISTER'] });
    }
    adminMode = 'granted';
    sent.length = 0;
    assert.equal((await writeDigest({ deps })).graphIngest.ok, true);
    assert.equal(sent.length, 1);

    adminMode = 'revoked';
    sent.length = 0;
    permissionChecks.length = 0;
    assert.equal((await writeDigest({ deps, adminAccountId: 'admin-1' })).graphIngest.adminVerificationFailed, true);
    assert.equal(permissionChecks[0].principal, 'user');
    assert.equal(sent.length, 0);
  } finally {
    adminMode = 'granted';
  }
});
