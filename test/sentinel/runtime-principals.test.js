import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { state, response, reset } from './runtime-helpers.js';

const { createJiraClient } = await import('../../src/sentinel/runtime/jira.js');
const { createConfluenceClient } = await import('../../src/sentinel/runtime/confluence.js');
beforeEach(reset);

const operations = {
  jira: (preferUser) => createJiraClient({ preferUser }).execute({ op: 'comment', issueKey: 'PROJ-1', text: 'note' }),
  confluence: (preferUser) => createConfluenceClient({ preferUser }).upsertDailyPage({ spaceKey: 'TEAM', title: 'Digest', storage: '<p>digest</p>' }),
};

for (const [service, run] of Object.entries(operations)) {
  for (const failure of [500, 503, 429, 'network timeout']) {
    test(service + ': user request fails closed without calling asApp on ' + failure, async (t) => {
      // Remove retry delays while keeping the retry logic itself.
      t.mock.method(globalThis, 'setTimeout', originalImmediate());
      state.app = async () => response(200, {});
      state.user = async () => {
        if (typeof failure === 'number') return response(failure, {});
        throw new Error(failure);
      };
      await assert.rejects(run(true), (error) => {
        assert.equal(error.retryable, true);
        return true;
      });
      assert.equal(state.calls.length, 3);
      assert.ok(state.calls.every((c) => c.principal === 'user'));
    });
  }

  test(service + ': a hung user request times out with a retryable error and never calls asApp', async (t) => {
    t.mock.method(globalThis, 'setTimeout', originalImmediate());
    state.app = async () => response(200, {});
    state.user = () => new Promise(() => {});
    await assert.rejects(run(true), (error) => error.code === 'TIMEOUT' && error.retryable === true);
    assert.equal(state.calls.length, 3);
    assert.ok(state.calls.every((c) => c.principal === 'user'));
  });

  test(service + ': user denial is not retried and does not call asApp', async () => {
    state.user = async () => response(403, { message: 'Forbidden' });
    state.app = async () => response(200, {});
    await assert.rejects(run(true), (error) => error.status === 403 && error.retryable === false);
    assert.deepEqual(state.calls.map((c) => c.principal), ['user']);
  });

  test(service + ': background requests still use asApp', async () => {
    state.app = async () => response(403, { message: 'Forbidden' });
    await assert.rejects(run(false), (error) => error.status === 403);
    assert.deepEqual(state.calls.map((c) => c.principal), ['app']);
  });
}

function originalImmediate() {
  const actual = globalThis.setTimeout;
  return (fn) => actual(fn, 0);
}
