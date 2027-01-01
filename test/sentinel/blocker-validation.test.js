import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideAndApply, runScan } from '../../src/sentinel/lib/engine.js';
import { buildOperations } from '../../src/sentinel/lib/plans.js';
import { createMemoryStore } from '../../src/sentinel/lib/store.js';
import { fallbackExplanation } from '../../src/sentinel/lib/fallback.js';
import { mergeModelExplanations } from '../../src/sentinel/lib/grok.js';

const NOW = '2026-11-13T18:00:00.000Z';
const issue = (key, links = []) => ({
  key,
  fields: {
    summary: key,
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    updated: NOW,
    created: '2026-11-03T09:00:00.000Z',
    issuelinks: links,
  },
});
const link = (key) => ({ type: { name: 'Blocks', inward: 'is blocked by' }, inwardIssue: { key, fields: {} } });

function harness(model = true) {
  const store = createMemoryStore();
  const executed = [];
  const data = { issues: [issue('PROJ-1', [link('PROJ-2'), link('SECRET-1')]), issue('PROJ-2'), issue('SECRET-1')] };
  const deps = {
    store,
    env: model ? { XAI_API_KEY: 'test-key' } : {},
    grokRetries: 0,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ risks: [{
        id: 'blocked:PROJ-1',
        explanation: 'Blocked.',
        fix: { kind: 'unblock', issueKey: 'PROJ-1', blockerKeys: ['PROJ-2', 'PROJ-99', 'SECRET-1', '../PROJ-2', 'proj-2', 5, 'PROJ-2'] },
      }] }) } }] }),
    }),
    jira: {
      loadProject: async (projectKey) => {
        if (data.fail) throw new Error('Jira unavailable');
        return { projectKey, sprint: { id: 1, name: 'Sprint' }, issues: data.issues };
      },
      execute: async (operation) => { executed.push(operation); return { ok: true }; },
    },
  };
  return { deps, store, executed, data };
}

const approve = (deps, proposalId = 'proposal:blocked:PROJ-1') =>
  decideAndApply({ projectKey: 'PROJ', proposalId, decision: 'approve', actor: 'u', deps, now: NOW });

for (const model of [true, false]) {
  test((model ? 'model' : 'fallback') + ' unblock proposals keep only blockers in the current project sprint', async () => {
    const h = harness(model);
    const scan = await runScan({ projectKey: 'PROJ', deps: h.deps, now: NOW, force: true });
    assert.equal(scan.ok, true, scan.error);
    const proposal = (await h.store.listProposals('PROJ')).find((p) => p.id === 'proposal:blocked:PROJ-1');
    assert.deepEqual(proposal.fix.blockerKeys, ['PROJ-2']);
    const applied = await approve(h.deps);
    assert.equal(applied.ok, true, applied.error);
    assert.deepEqual(h.executed.map((op) => op.issueKey), ['PROJ-1', 'PROJ-2']);
  });
}

test('model blocker keys are dropped when no sprint issue list is supplied', () => {
  const risk = { id: 'r', issueKey: 'PROJ-1', projectKey: 'PROJ', suggestedFix: { kind: 'comment', issueKey: 'PROJ-1' } };
  const parsed = { risks: [{ id: 'r', explanation: 'x', fix: { kind: 'unblock', issueKey: 'PROJ-1', blockerKeys: ['PROJ-2'] } }] };
  const merged = mergeModelExplanations([risk], [fallbackExplanation(risk)], parsed, {});
  assert.deepEqual(merged[0].fix.blockerKeys, []);
});

test('approval rejects old or stale blocker proposals before any write', async () => {
  for (const blockers of [['SECRET-1'], ['PROJ-2', 'PROJ-99'], ['not a key'], [42], 'PROJ-2']) {
    const h = harness();
    await h.store.putProposal('PROJ', { id: 'old', status: 'pending', issueKey: 'PROJ-1', fix: { kind: 'unblock', issueKey: 'PROJ-1', blockerKeys: blockers } });
    const result = await approve(h.deps, 'old');
    assert.equal(result.ok, false);
    assert.deepEqual(h.executed, []);
  }
  const h = harness();
  await runScan({ projectKey: 'PROJ', deps: h.deps, now: NOW, force: true });
  h.data.issues = [issue('PROJ-1')];
  assert.equal((await approve(h.deps)).ok, false);
  h.data.fail = true;
  assert.equal((await approve(h.deps)).ok, false);
  assert.deepEqual(h.executed, []);
});

test('operation planning fails closed without an allowed sprint issue list', () => {
  const proposal = { id: 'p', status: 'approved', issueKey: 'PROJ-1', fix: { kind: 'unblock', issueKey: 'PROJ-1', blockerKeys: ['PROJ-2'] } };
  assert.throws(() => buildOperations(proposal), /outside the current sprint/);
  assert.equal(buildOperations(proposal, { allowedIssueKeys: ['PROJ-1', 'PROJ-2'] }).length, 2);
});
