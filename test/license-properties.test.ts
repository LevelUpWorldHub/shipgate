// Property tests: every paid entry point denies or no-ops when the app is not
// licensed, and makes no KVS access and no Jira, Confluence, or graph write.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';

const calls = { kvsGet: 0, kvsSet: 0, kvsDelete: 0, apiRead: 0, apiWrite: 0, graphWrite: 0 };
const kv = new Map<string, unknown>();

function resetCalls() {
  for (const key of Object.keys(calls) as (keyof typeof calls)[]) calls[key] = 0;
}
function kvsTouches() {
  return calls.kvsGet + calls.kvsSet + calls.kvsDelete;
}
function writes() {
  return calls.kvsSet + calls.kvsDelete + calls.apiWrite + calls.graphWrite;
}

vi.mock('@forge/kvs', () => {
  const kvs = {
    get: async (key: string) => { calls.kvsGet += 1; return kv.get(key); },
    set: async (key: string, value: unknown) => { calls.kvsSet += 1; kv.set(key, value); },
    delete: async (key: string) => { calls.kvsDelete += 1; kv.delete(key); },
  };
  return { default: { kvs }, kvs };
});

vi.mock('@forge/teamwork-graph', () => ({
  graph: {
    setObjects: async () => { calls.graphWrite += 1; return { success: true }; },
    deleteObjects: async () => { calls.graphWrite += 1; return { success: true }; },
  },
}));

vi.mock('@forge/api', () => {
  const respond = (options?: { method?: string }) => {
    const method = String(options?.method || 'GET').toUpperCase();
    if (method === 'GET') calls.apiRead += 1;
    else calls.apiWrite += 1;
    const body = { permissions: { ADMINISTER: { havePermission: true }, ADMINISTER_PROJECTS: { havePermission: true }, BROWSE_PROJECTS: { havePermission: true } }, values: [], issues: [], results: [] };
    return Promise.resolve({ status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) });
  };
  const client = {
    requestJira: async (_url: unknown, options?: { method?: string }) => respond(options),
    requestConfluence: async (_url: unknown, options?: { method?: string }) => respond(options),
    requestTeamworkGraph: async () => respond(),
  };
  const api = { asUser: () => client, asApp: () => client, fetch: async () => respond({ method: 'POST' }) };
  const route = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, part, i) => acc + part + (i < values.length ? String(values[i]) : ''), '');
  return { default: api, route };
});

vi.mock('@forge/resolver', () => {
  class Resolver {
    definitions: Record<string, (req: unknown) => unknown> = {};
    define(name: string, fn: (req: unknown) => unknown) { this.definitions[name] = fn; }
    getDefinitions() {
      return (req: { call: { functionKey: string; payload?: unknown } }, context: unknown) =>
        this.definitions[req.call.functionKey]({ payload: req.call.payload, context });
    }
  }
  return { default: Resolver };
});

import { readLicense, isLicensed, TRIAL_UNLOCKS_PAID } from '../src/license.js';
import * as shipgate from '../src/index';
import * as actions from '../src/actions';
import * as sentinel from '../src/sentinel/index.js';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const shipgateHandler = shipgate.handler as unknown as (req: unknown, context: unknown) => Promise<Record<string, unknown>>;
const sentinelHandler = sentinel.handler as unknown as (req: unknown, context: unknown) => Promise<unknown>;

const ACTIVE = { active: true, type: 'COMMERCIAL' };
const ACCOUNT = 'admin';

const licenseArb = fc.oneof(
  fc.constant<{ label: string; value: unknown }>({ label: 'missing', value: undefined }),
  fc.constant({ label: 'null', value: null }),
  fc.constant({ label: 'false', value: false }),
  fc.constant({ label: 'true', value: true }),
  fc.string().map((value) => ({ label: 'string', value })),
  fc.constantFrom('active', 'inactive', 'trial', 'COMMERCIAL').map((value) => ({ label: 'string', value })),
  fc.integer().map((value) => ({ label: 'number', value })),
  fc.constant({ label: 'array', value: [] }),
  fc.constant({ label: 'active', value: ACTIVE }),
  fc.constant({ label: 'inactive', value: { active: false, type: 'COMMERCIAL' } }),
  fc.constant({ label: 'inactive-trial', value: { active: false, isEvaluation: true, type: 'TRIAL' } }),
  fc.constant({ label: 'trial', value: { active: true, isEvaluation: true } }),
  fc.constant({ label: 'trial-type', value: { active: true, isEvaluation: false, type: 'TRIAL' } }),
  fc.constant({ label: 'evaluation', value: { active: true, isEvaluation: true, type: 'COMMERCIAL' } }),
  fc.constant({ label: 'malformed-empty', value: {} }),
  fc.constant({ label: 'malformed-string-active', value: { active: 'true' } }),
  fc.constant({ label: 'malformed-number-active', value: { active: 1 } }),
  fc.record({ active: fc.oneof(fc.boolean(), fc.string(), fc.constant(null)), isEvaluation: fc.boolean(), type: fc.constantFrom('TRIAL', 'COMMERCIAL', '') }).map((value) => ({ label: 'malformed-record', value })),
);

function expectedLicensed(value: unknown, override: boolean): boolean {
  if (value === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) return override;
  const license = value as { active?: unknown; isEvaluation?: unknown; type?: unknown };
  if (license.active !== true) return false;
  const trial = license.isEvaluation === true || license.type === 'TRIAL';
  return trial ? TRIAL_UNLOCKS_PAID : true;
}

function contextWith(value: unknown): Record<string, unknown> {
  const ctx: Record<string, unknown> = { accountId: ACCOUNT, principal: { accountId: ACCOUNT } };
  if (value !== undefined) ctx.license = value;
  return ctx;
}

const runtimeGlobal = globalThis as typeof globalThis & { __forge_runtime__?: unknown };
beforeEach(() => {
  kv.clear();
  kv.set('config', { projects: ['PROJ'], spaceKey: 'TEAM', thresholds: {} });
  resetCalls();
  delete process.env.LICENSE_DEV_OVERRIDE;
  runtimeGlobal.__forge_runtime__ = { appContext: { environmentType: 'DEVELOPMENT' } };
});
afterEach(() => {
  delete process.env.LICENSE_DEV_OVERRIDE;
  delete runtimeGlobal.__forge_runtime__;
});

const SEED = 20261226;
const RUNS = 200;

describe('license policy properties', () => {
  it('readLicense matches the fail-closed policy for every license state', () => {
    fc.assert(fc.property(licenseArb, fc.boolean(), ({ value }, override) => {
      if (override) process.env.LICENSE_DEV_OVERRIDE = '1';
      else delete process.env.LICENSE_DEV_OVERRIDE;
      const ctx = value === undefined ? {} : { license: value };
      expect(isLicensed(ctx)).toBe(expectedLicensed(value, override));
      expect(readLicense(ctx).licensed).toBe(expectedLicensed(value, override));
    }), { seed: SEED, numRuns: RUNS });
  });

  it('a client payload license flag never changes the decision', () => {
    fc.assert(fc.property(licenseArb, ({ value }) => {
      const ctx = contextWith(value);
      const before = isLicensed(ctx);
      const spoofed = { ...ctx, payload: { license: ACTIVE, licensed: true } };
      expect(isLicensed(spoofed)).toBe(before);
    }), { seed: SEED, numRuns: RUNS });
  });
});

async function capture(fn: () => Promise<unknown>, deniedWhen: (result: unknown) => boolean): Promise<{ denied: boolean }> {
  try {
    const result = await fn();
    return { denied: deniedWhen(result) };
  } catch (error) {
    return { denied: /not licensed/i.test(String((error as Error)?.message || error)) };
  }
}

const unlicensedResult = (result: unknown) => {
  const r = result as { licensed?: boolean; error?: { code?: string } | string } | undefined;
  if (!r || typeof r !== 'object') return false;
  if (r.licensed === false) return true;
  if (r.error && typeof r.error === 'object' && r.error.code === 'UNLICENSED') return true;
  return false;
};

const shipgateResolvers: [string, unknown][] = [
  ['getReleaseAssessment', { issueKey: 'PAY-214', fixture: true }],
  ['getProjectBoard', { projectKey: 'PAY', fixture: true }],
  ['runShipgateAction', { action: 'trace-blast-radius', issueKey: 'PAY-214', fixture: true }],
];
const shipgateActions: [string, AnyFn][] = [
  ['evaluateReleaseReadiness', actions.evaluateReleaseReadiness as AnyFn],
  ['traceBlastRadius', actions.traceBlastRadius as AnyFn],
  ['draftRollbackChecklist', actions.draftRollbackChecklist as AnyFn],
  ['checkRunbookDrift', actions.checkRunbookDrift as AnyFn],
];
const sentinelResolvers: [string, unknown][] = [
  ['getProjectView', { projectKey: 'PROJ' }],
  ['getIssueView', { projectKey: 'PROJ', issueKey: 'PROJ-1' }],
  ['getConfluenceView', {}],
  ['scanNow', { projectKey: 'PROJ' }],
  ['setWatch', { projectKey: 'PROJ', watch: true }],
  ['saveSettings', { projectKey: 'PROJ', spaceKey: 'EVIL' }],
  ['decide', { projectKey: 'PROJ', proposalId: 'p1', decision: 'approve' }],
  ['writeDigest', { projectKey: 'PROJ', spaceKey: 'EVIL' }],
];
const sentinelActions = [
  'actionScanProject', 'actionExplainIssue', 'actionListPending', 'actionProjectHealth', 'actionGraphContext',
  'actionProposeFix', 'actionApproveFix', 'actionDismissFix', 'actionWriteDigest',
] as const;
const sentinelPayload = { projectKey: 'PROJ', issueKey: 'PROJ-1', riskId: 'r1', proposalId: 'p1', confirm: true };

describe('every paid entry point fails closed', () => {
  for (const [key, payload] of shipgateResolvers) {
    it('ShipGate resolver ' + key + ' denies unlicensed states', async () => {
      await fc.assert(fc.asyncProperty(licenseArb, async ({ value }) => {
        delete process.env.LICENSE_DEV_OVERRIDE;
        resetCalls();
        const outcome = await capture(() => shipgateHandler({ call: { functionKey: key, payload } }, contextWith(value)), unlicensedResult);
        if (!expectedLicensed(value, false)) {
          expect(outcome.denied).toBe(true);
          expect(writes()).toBe(0);
        }
      }), { seed: SEED, numRuns: RUNS });
    });
  }

  for (const [name, fn] of shipgateActions) {
    it('ShipGate action ' + name + ' denies unlicensed states', async () => {
      await fc.assert(fc.asyncProperty(licenseArb, async ({ value }) => {
        delete process.env.LICENSE_DEV_OVERRIDE;
        resetCalls();
        const outcome = await capture(() => fn({ issueKey: 'PAY-214', fixture: true }, contextWith(value)), unlicensedResult);
        if (!expectedLicensed(value, false)) {
          expect(outcome.denied).toBe(true);
          expect(writes()).toBe(0);
        }
      }), { seed: SEED, numRuns: RUNS });
    });
  }

  for (const [key, payload] of sentinelResolvers) {
    it('Sentinel resolver ' + key + ' denies unlicensed states with no KVS or API writes', async () => {
      await fc.assert(fc.asyncProperty(licenseArb, async ({ value }) => {
        delete process.env.LICENSE_DEV_OVERRIDE;
        resetCalls();
        const outcome = await capture(() => sentinelHandler({ call: { functionKey: key, payload } }, contextWith(value)), () => false);
        if (!expectedLicensed(value, false)) {
          expect(outcome.denied).toBe(true);
          expect(writes()).toBe(0);
          expect(kvsTouches()).toBe(0);
        }
      }), { seed: SEED, numRuns: RUNS });
    });
  }

  for (const name of sentinelActions) {
    it('Sentinel action ' + name + ' denies unlicensed states with no KVS or API writes', async () => {
      await fc.assert(fc.asyncProperty(licenseArb, async ({ value }) => {
        delete process.env.LICENSE_DEV_OVERRIDE;
        resetCalls();
        const fn = (sentinel as unknown as Record<string, AnyFn>)[name];
        const outcome = await capture(() => fn(sentinelPayload, contextWith(value)), unlicensedResult);
        if (!expectedLicensed(value, false)) {
          expect(outcome.denied).toBe(true);
          expect(writes()).toBe(0);
          expect(kvsTouches()).toBe(0);
        }
      }), { seed: SEED, numRuns: RUNS });
    });
  }

  const background: [string, Record<string, unknown>][] = [
    ['scheduledScan', {}],
    ['scheduledDigest', {}],
    ['onIssueEvent', { issue: { key: 'PROJ-1', fields: { project: { key: 'PROJ' } } } }],
    ['onConnectionChange', { action: 'CREATED', connectionId: 'conn-1', name: 'conn' }],
  ];
  const placements = ['context-arg', 'event', 'context-wins'] as const;

  for (const [name, baseEvent] of background) {
    it('Sentinel ' + name + '(event, context) no-ops unlicensed states before any KVS access', async () => {
      await fc.assert(fc.asyncProperty(licenseArb, fc.constantFrom(...placements), async ({ value }, placement) => {
        delete process.env.LICENSE_DEV_OVERRIDE;
        resetCalls();
        const event: Record<string, unknown> = { ...baseEvent };
        let context: Record<string, unknown> | undefined;
        if (placement === 'context-arg') context = value === undefined ? {} : { license: value };
        if (placement === 'event' && value !== undefined) event.license = value;
        if (placement === 'context-wins') {
          event.license = ACTIVE;
          context = value === undefined ? {} : { license: value };
        }
        const fn = (sentinel as unknown as Record<string, AnyFn>)[name];
        await fn(event, context);
        // context-wins with an empty context falls back to the event license (active).
        const licensed = placement === 'context-wins' && value === undefined ? true : expectedLicensed(value, false);
        if (!licensed) {
          expect(kvsTouches(), name + ' ' + placement + ' ' + JSON.stringify(value)).toBe(0);
          expect(writes()).toBe(0);
        }
      }), { seed: SEED, numRuns: RUNS });
    });
  }

  it('background handlers stay closed when the context argument is inactive and the event says active', async () => {
    for (const [name, baseEvent] of background) {
      resetCalls();
      const fn = (sentinel as unknown as Record<string, AnyFn>)[name];
      await fn({ ...baseEvent, license: ACTIVE }, { license: { active: false } });
      expect(kvsTouches(), name).toBe(0);
    }
  });

  it('LICENSE_DEV_OVERRIDE=1 lets a missing license through, and nothing else does', async () => {
    resetCalls();
    await sentinel.scheduledScan({}, {});
    expect(kvsTouches()).toBe(0);
    process.env.LICENSE_DEV_OVERRIDE = 'true';
    await sentinel.scheduledScan({}, {});
    expect(kvsTouches()).toBe(0);
    process.env.LICENSE_DEV_OVERRIDE = '1';
    await sentinel.scheduledScan({}, {});
    expect(kvsTouches()).toBeGreaterThan(0);
  });
});

describe('status resolvers stay readable when unlicensed', () => {
  it('getLicenseStatus reports missing as unlicensed', async () => {
    const a = await shipgateHandler({ call: { functionKey: 'getLicenseStatus' } }, {});
    expect(a).toMatchObject({ ok: true, license: { licensed: false, state: 'missing' } });
    const b = await sentinelHandler({ call: { functionKey: 'getLicenseStatus' } }, { license: false }) as { license: { licensed: boolean } };
    expect(b.license.licensed).toBe(false);
  });
});
