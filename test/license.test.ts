import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';

vi.mock('@forge/api', () => ({
  default: {
    asUser: () => ({ requestJira: vi.fn(), requestConfluence: vi.fn() }),
    asApp: () => ({ requestJira: vi.fn(), requestConfluence: vi.fn() }),
  },
  route: (strings: TemplateStringsArray) => strings.join(''),
}));
vi.mock('@forge/resolver', () => {
  class Resolver {
    definitions: Record<string, (req: unknown) => unknown> = {};
    define(name: string, fn: (req: unknown) => unknown) {
      this.definitions[name] = fn;
    }
    getDefinitions() {
      return (req: { call: { functionKey: string; payload?: unknown } }, context: unknown) =>
        this.definitions[req.call.functionKey]({ payload: req.call.payload, context });
    }
  }
  return { default: Resolver };
});

import { readLicense, isLicensed, licenseContext, TRIAL_UNLOCKS_PAID, UNLICENSED_CODE } from '../src/license.js';
import * as index from '../src/index';
import * as actions from '../src/actions';

type Handler = (req: { call: { functionKey: string; payload?: unknown } }, context: unknown) => Promise<{ ok: boolean; error?: { code: string; message: string }; license?: { licensed: boolean; state: string } } & Record<string, unknown>>;
const handler = index.handler as unknown as Handler;

const ACTIVE = { active: true, type: 'COMMERCIAL' };
const TRIAL = { active: true, type: 'COMMERCIAL', isEvaluation: true, trialEndDate: '2027-01-31' };
const INACTIVE = { active: false, type: 'COMMERCIAL' };

const runtimeGlobal = globalThis as typeof globalThis & { __forge_runtime__?: unknown };
beforeEach(() => { runtimeGlobal.__forge_runtime__ = { appContext: { environmentType: 'DEVELOPMENT' } }; });
afterEach(() => {
  delete process.env.LICENSE_DEV_OVERRIDE;
  delete runtimeGlobal.__forge_runtime__;
});

describe('license override environments', () => {
  for (const environment of ['DEVELOPMENT', 'STAGING', 'PRODUCTION', 'UNKNOWN', '', 'development', undefined]) {
    it('applies LICENSE_DEV_OVERRIDE only in Forge development or staging: ' + String(environment), async () => {
      runtimeGlobal.__forge_runtime__ = { appContext: { environmentType: environment } };
      process.env.LICENSE_DEV_OVERRIDE = '1';
      const allowed = environment === 'DEVELOPMENT' || environment === 'STAGING';
      expect(readLicense({}).licensed).toBe(allowed);
      expect(readLicense(undefined).licensed).toBe(allowed);
      expect(isLicensed({ accountId: 'user', license: INACTIVE })).toBe(false);
      expect(isLicensed({ accountId: 'user', license: ACTIVE })).toBe(true);
      const status = await handler({ call: { functionKey: 'getLicenseStatus' } }, { accountId: 'user' });
      expect(status.license?.licensed).toBe(allowed);
      const action = await actions.evaluateReleaseReadiness({ issueKey: 'PAY-214', fixture: true });
      expect(action.ok).toBe(allowed);
    });
  }

  it('ignores the override without a Forge runtime or with a conflicting environment', () => {
    process.env.LICENSE_DEV_OVERRIDE = '1';
    delete runtimeGlobal.__forge_runtime__;
    expect(isLicensed({})).toBe(false);
    expect(isLicensed({ environmentType: 'DEVELOPMENT' })).toBe(false);
    runtimeGlobal.__forge_runtime__ = {};
    expect(isLicensed({})).toBe(false);
    runtimeGlobal.__forge_runtime__ = { appContext: { environmentType: 'PRODUCTION' } };
    expect(isLicensed({ environmentType: 'DEVELOPMENT' })).toBe(false);
    runtimeGlobal.__forge_runtime__ = { appContext: { environmentType: 'DEVELOPMENT' } };
    expect(isLicensed({ environmentType: 'PRODUCTION' })).toBe(false);
  });
});

describe('license state', () => {
  it('treats an active commercial license as licensed', () => {
    expect(readLicense({ license: ACTIVE })).toMatchObject({ licensed: true, state: 'active' });
  });
  it('treats an active evaluation license as a licensed trial', () => {
    expect(readLicense({ license: TRIAL })).toMatchObject({ licensed: true, state: 'trial', isEvaluation: true });
  });
  it('treats an inactive license as unlicensed', () => {
    expect(readLicense({ license: INACTIVE })).toMatchObject({ licensed: false, state: 'inactive' });
    expect(readLicense({ license: {} })).toMatchObject({ licensed: false, state: 'inactive' });
    expect(readLicense({ license: { active: 'true' } })).toMatchObject({ licensed: false });
  });
  it('fails closed when the license is missing, null, or not an object', () => {
    delete process.env.LICENSE_DEV_OVERRIDE;
    for (const ctx of [undefined, null, {}, { license: undefined }, { license: null }, { license: false }, { license: 'inactive' }, { license: 0 }, { license: [] }]) {
      expect(readLicense(ctx), JSON.stringify(ctx)).toMatchObject({ licensed: false, state: 'missing' });
    }
    expect(readLicense({ license: false })).toMatchObject({ licensed: false });
  });
  it('unlocks development only with the explicit LICENSE_DEV_OVERRIDE=1 flag', () => {
    delete process.env.LICENSE_DEV_OVERRIDE;
    expect(readLicense({})).toMatchObject({ licensed: false });
    for (const value of ['true', 'yes', '0', '']) {
      process.env.LICENSE_DEV_OVERRIDE = value;
      expect(readLicense({}), value).toMatchObject({ licensed: false, state: 'missing' });
    }
    process.env.LICENSE_DEV_OVERRIDE = '1';
    expect(readLicense({})).toMatchObject({ licensed: true, state: 'development' });
    expect(readLicense(undefined)).toMatchObject({ licensed: true, state: 'development' });
    // The override never turns an explicit inactive license into a licensed one.
    expect(readLicense({ license: { active: false } })).toMatchObject({ licensed: false, state: 'inactive' });
    delete process.env.LICENSE_DEV_OVERRIDE;
  });
  it('keeps trial and evaluation licenses on the documented TRIAL_UNLOCKS_PAID policy', () => {
    expect(TRIAL_UNLOCKS_PAID).toBe(true);
    expect(readLicense({ license: TRIAL }).licensed).toBe(TRIAL_UNLOCKS_PAID);
    expect(readLicense({ license: { active: true, type: 'TRIAL' } }).licensed).toBe(TRIAL_UNLOCKS_PAID);
    expect(readLicense({ license: { active: false, isEvaluation: true } })).toMatchObject({ licensed: false });
  });
  it('picks the license from the context argument of (event, context) handlers', () => {
    expect(isLicensed(licenseContext({}, { license: INACTIVE }))).toBe(false);
    expect(isLicensed(licenseContext({ license: ACTIVE }, { license: INACTIVE }))).toBe(false);
    expect(isLicensed(licenseContext({ license: ACTIVE }, {}))).toBe(true);
    expect(isLicensed(licenseContext({}, {}))).toBe(false);
  });
  it('reads the license from the platform context, including a nested trigger context', () => {
    expect(isLicensed({ context: { license: INACTIVE } })).toBe(false);
    expect(isLicensed({ context: { license: ACTIVE } })).toBe(true);
  });
});

describe('ShipGate paid features are gated server-side', () => {
  const call = (functionKey: string, payload: unknown, context: unknown) =>
    handler({ call: { functionKey, payload } }, context);

  it('refuses the issue panel, board, and actions when the license is inactive', async () => {
    const ctx = { license: INACTIVE };
    for (const [key, payload] of [
      ['getReleaseAssessment', { issueKey: 'PAY-214', fixture: true }],
      ['getProjectBoard', { projectKey: 'PAY', fixture: true }],
      ['runShipgateAction', { action: 'trace-blast-radius', issueKey: 'PAY-214', fixture: true }],
    ] as const) {
      const result = await call(key, payload, ctx);
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe(UNLICENSED_CODE);
    }
  });

  it('ignores a license flag sent by the client', async () => {
    const result = await call(
      'getReleaseAssessment',
      { issueKey: 'PAY-214', fixture: true, license: ACTIVE, licensed: true },
      { license: INACTIVE },
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe(UNLICENSED_CODE);
  });

  it('serves paid features for active and trial licenses, and refuses a missing license', async () => {
    for (const license of [ACTIVE, TRIAL]) {
      const result = await call('getReleaseAssessment', { issueKey: 'PAY-214', fixture: true }, { license });
      expect(result.ok).toBe(true);
    }
    delete process.env.LICENSE_DEV_OVERRIDE;
    const missing = await call('getReleaseAssessment', { issueKey: 'PAY-214', fixture: true }, {});
    expect(missing.ok).toBe(false);
    expect(missing.error?.code).toBe(UNLICENSED_CODE);
  });

  it('always reports the license status so the UI can show the unlicensed state', async () => {
    expect(await call('getLicenseStatus', {}, { license: INACTIVE })).toMatchObject({ ok: true, license: { licensed: false, state: 'inactive' } });
    expect(await call('getLicenseStatus', {}, { license: TRIAL })).toMatchObject({ ok: true, license: { licensed: true, state: 'trial' } });
    expect(await call('getLicenseStatus', {}, {})).toMatchObject({ ok: true, license: { licensed: false, state: 'missing' } });
  });

  it('refuses Rovo actions when the license is inactive and serves them when active', async () => {
    for (const fn of [actions.evaluateReleaseReadiness, actions.traceBlastRadius, actions.draftRollbackChecklist, actions.checkRunbookDrift]) {
      const denied = await fn({ issueKey: 'PAY-214', fixture: true }, { license: INACTIVE });
      expect(denied.ok).toBe(false);
      expect(denied.error?.code).toBe(UNLICENSED_CODE);
      const allowed = await fn({ issueKey: 'PAY-214', fixture: true }, { license: ACTIVE });
      expect(allowed.ok).toBe(true);
    }
  });
});

describe('manifest licensing', () => {
  const manifest = yaml.load(readFileSync('manifest.yml', 'utf8')) as {
    app: { id: string; runtime: { name: string }; licensing?: { enabled?: boolean } };
    modules: {
      trigger: { filter?: { appIsLicensed?: boolean } }[];
      scheduledTrigger: { filter?: { appIsLicensed?: boolean } }[];
      function: { key: string; handler: string }[];
    };
  };
  it('enables licensing for Paid via Atlassian', () => {
    expect(manifest.app.licensing?.enabled).toBe(true);
  });
  it('keeps the registered ShipGate app id and the Node 22 runtime', () => {
    expect(manifest.app.id).toBe('ari:cloud:ecosystem::app/6e53dcc7-4242-4911-bd15-cf574d17aa69');
    expect(manifest.app.runtime.name).toBe('nodejs22.x');
  });
  it('skips Sprint Sentinel triggers and schedules when the app is unlicensed', () => {
    for (const t of manifest.modules.trigger) expect(t.filter?.appIsLicensed).toBe(true);
    for (const t of manifest.modules.scheduledTrigger) expect(t.filter?.appIsLicensed).toBe(true);
  });
  it('routes every Sprint Sentinel module to a sentinel handler', () => {
    const fns = manifest.modules.function as { key: string; handler: string }[];
    for (const key of ['fn-resolver', 'fn-hourly-scan', 'fn-daily-digest', 'fn-issue-watch', 'fn-connector', 'fn-approve-fix']) {
      const fn = fns.find((f) => f.key === key);
      expect(fn?.handler.startsWith('sentinel/index.')).toBe(true);
    }
  });
});
