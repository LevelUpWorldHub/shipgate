import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { buildDigestDocument } from '../../src/sentinel/lib/documents.js';
import { writeDigest } from '../../src/sentinel/lib/engine.js';
import { createMemoryStore } from '../../src/sentinel/lib/store.js';

const sent = [];
const apiMock = {};
const graphMock = { graph: { setObjects: async (request) => { sent.push(request); return { success: true }; } } };
if (Number(process.versions.node.split('.')[0]) >= 24) {
  mock.module('@forge/api', { exports: { default: apiMock } });
  mock.module('@forge/teamwork-graph', { exports: graphMock });
} else {
  mock.module('@forge/api', { defaultExport: apiMock, namedExports: { route: () => '' } });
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
