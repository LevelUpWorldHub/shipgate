import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideAndApply } from '../../src/sentinel/lib/engine.js';
import { buildOperations } from '../../src/sentinel/lib/plans.js';
import { createMemoryStore } from '../../src/sentinel/lib/store.js';

const NOW = '2026-11-13T18:00:00.000Z';
const kinds = {
  comment: { text: 'Status please.' },
  reassign: { accountId: 'bob' },
  rescope: { removeFromSprint: true },
  split: { summary: 'Extra scope' },
  unblock: { blockerKeys: [] },
};

function harness() {
  const store = createMemoryStore();
  const executed = [];
  const data = {
    fail: false,
    failComment: false,
    issues: [
      { key: 'PROJ-1', fields: { project: { key: 'PROJ' } } },
      { key: 'PROJ-2', fields: { project: { key: 'PROJ' } } },
      { key: 'PROJ-3', fields: { project: { key: 'SECRET' } } },
      { key: 'SECRET-9', fields: { project: { key: 'SECRET' } } },
    ],
  };
  const deps = {
    store,
    env: {},
    jira: {
      async loadProject(projectKey) {
        if (data.fail) throw new Error('Jira unavailable');
        return { projectKey, sprint: { id: 1, name: 'Sprint' }, issues: data.issues };
      },
      async execute(operation) {
        if (data.failComment && operation.op === 'comment') {
          data.failComment = false;
          throw new Error('Comment failed');
        }
        executed.push(operation);
        if (operation.op === 'backlog') data.issues = data.issues.filter((item) => item.key !== operation.issueKey);
        return { ok: true };
      },
    },
  };
  return { store, executed, data, deps };
}

async function setup(proposal) {
  const h = harness();
  await h.store.putProposal('PROJ', { id: 'p', status: 'pending', projectKey: 'PROJ', ...proposal });
  return h;
}

const decide = (h, decision = 'approve') =>
  decideAndApply({ projectKey: 'PROJ', proposalId: 'p', decision, actor: 'u', deps: h.deps, now: NOW });

for (const [kind, fields] of Object.entries(kinds)) {
  test('approval rejects a stored cross-project ' + kind + ' target without writing', async () => {
    for (const target of [
      { issueKey: 'SECRET-9', fix: { kind, ...fields, issueKey: 'SECRET-9' } },
      { issueKey: 'PROJ-1', fix: { kind, ...fields, issueKey: 'SECRET-9' } },
      { issueKey: 'SECRET-9', fix: { kind, ...fields } },
    ]) {
      const h = await setup(target);
      const result = await decide(h);
      assert.equal(result.ok, false);
      assert.match(result.error, /project/);
      assert.deepEqual(h.executed, []);
      const stored = (await h.store.listProposals('PROJ')).find((item) => item.id === 'p');
      assert.equal(stored.status, 'failed');
      const audit = await h.store.listAudit('PROJ');
      assert.equal(audit.at(-1).outcome, 'error');
    }
  });

  test('approval applies a ' + kind + ' target in the current project sprint', async () => {
    const h = await setup({ issueKey: 'PROJ-1', fix: { kind, ...fields } });
    const result = await decide(h);
    assert.equal(result.ok, true, result.error);
    assert.ok(h.executed.length > 0);
    for (const operation of h.executed) {
      assert.equal(operation.issueKey || operation.parentKey, 'PROJ-1');
    }
  });
}

test('approval rejects malformed, missing and out-of-sprint primary targets', async () => {
  for (const issueKey of ['PROJ-3', 'PROJ-99', 'proj-1', ' PROJ-1', '../PROJ-1', 42, ['PROJ-1'], { key: 'PROJ-1' }]) {
    const h = await setup({ issueKey, fix: { kind: 'comment' } });
    const result = await decide(h);
    assert.equal(result.ok, false, JSON.stringify(issueKey));
    assert.deepEqual(h.executed, []);
  }
  const missing = await setup({ issueKey: null, fix: { kind: 'comment' } });
  assert.equal((await decide(missing)).ok, false);
  assert.deepEqual(missing.executed, []);

  const stale = await setup({ issueKey: 'PROJ-2', fix: { kind: 'comment', issueKey: 'PROJ-2' } });
  stale.data.issues = stale.data.issues.filter((item) => item.key !== 'PROJ-2');
  const result = await decide(stale);
  assert.equal(result.ok, false);
  assert.match(result.error, /current sprint/);
  assert.deepEqual(stale.executed, []);
});

test('approval rejects a stored proposal or split belonging to another project', async () => {
  for (const proposal of [
    { projectKey: 'SECRET', issueKey: 'SECRET-9', fix: { kind: 'comment' } },
    { projectKey: 'SECRET', issueKey: 'PROJ-1', fix: { kind: 'comment' } },
    { projectKey: '', issueKey: 'PROJ-1', fix: { kind: 'comment' } },
    { issueKey: 'PROJ-1', fix: { kind: 'split', projectKey: 'SECRET' } },
  ]) {
    const h = await setup(proposal);
    const result = await decide(h);
    assert.equal(result.ok, false);
    assert.deepEqual(h.executed, []);
  }
});

test('approval fails closed when the current sprint cannot be read', async () => {
  const h = await setup({ issueKey: 'PROJ-1', fix: { kind: 'comment' } });
  h.data.fail = true;
  const result = await decide(h);
  assert.equal(result.ok, false);
  assert.match(result.error, /Jira unavailable/);
  assert.deepEqual(h.executed, []);
});

test('legacy proposals use the project they are stored under and invalid proposals can be dismissed', async () => {
  const legacy = await setup({ projectKey: undefined, issueKey: 'PROJ-1', fix: { kind: 'comment' } });
  assert.equal((await decide(legacy)).ok, true);
  const bad = await setup({ projectKey: undefined, issueKey: 'SECRET-9', fix: { kind: 'comment' } });
  assert.equal((await decide(bad)).ok, false);
  assert.equal((await decide(bad, 'dismiss')).ok, true);
  assert.deepEqual(bad.executed, []);
});

test('operation planning fails closed for an approved target without a sprint issue list', () => {
  const proposal = { id: 'p', status: 'approved', projectKey: 'PROJ', issueKey: 'PROJ-1', fix: { kind: 'comment' } };
  assert.throws(() => buildOperations(proposal, { projectKey: 'PROJ' }), /current sprint/);
});

test('a retry can finish after the same proposal moved its issue out of the sprint', async () => {
  const h = await setup({ issueKey: 'PROJ-1', fix: { kind: 'rescope', removeFromSprint: true } });
  h.data.failComment = true;
  assert.equal((await decide(h)).ok, false);
  assert.deepEqual(h.executed.map((item) => item.op), ['backlog']);
  const retry = await decide(h);
  assert.equal(retry.ok, true, retry.error);
  assert.deepEqual(h.executed.map((item) => item.op), ['backlog', 'comment']);

  const other = await setup({
    issueKey: 'PROJ-99',
    status: 'failed',
    fix: { kind: 'rescope', removeFromSprint: true },
    completedOps: [{ index: 0, signature: JSON.stringify({ op: 'backlog', issueKey: 'PROJ-1' }), result: { ok: true } }],
  });
  assert.equal((await decide(other)).ok, false);
  assert.deepEqual(other.executed, []);

  const cross = await setup({
    issueKey: 'SECRET-9',
    status: 'failed',
    fix: { kind: 'rescope', removeFromSprint: true },
    completedOps: [{ index: 0, signature: JSON.stringify({ op: 'backlog', issueKey: 'SECRET-9' }), result: { ok: true } }],
  });
  assert.equal((await decide(cross)).ok, false);
  assert.deepEqual(cross.executed, []);
});
