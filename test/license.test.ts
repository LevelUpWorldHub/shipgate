import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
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

import { readLicense, isLicensed, UNLICENSED_CODE } from '../src/license.js';
import * as index from '../src/index';
import * as actions from '../src/actions';

type Handler = (req: { call: { functionKey: string; payload?: unknown } }, context: unknown) => Promise<{ ok: boolean; error?: { code: string; message: string }; license?: { licensed: boolean; state: string } } & Record<string, unknown>>;
const handler = index.handler as unknown as Handler;

const ACTIVE = { active: true, type: 'COMMERCIAL' };
const TRIAL = { active: true, type: 'COMMERCIAL', isEvaluation: true, trialEndDate: '2027-01-31' };
const INACTIVE = { active: false, type: 'COMMERCIAL' };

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
  it('treats a missing license (development, unlisted, custom environment) as development', () => {
    expect(readLicense({})).toMatchObject({ licensed: true, state: 'development' });
    expect(readLicense(undefined)).toMatchObject({ licensed: true, state: 'development' });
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

  it('serves paid features for active, trial, and development licenses', async () => {
    for (const license of [ACTIVE, TRIAL, undefined]) {
      const ctx = license ? { license } : {};
      const result = await call('getReleaseAssessment', { issueKey: 'PAY-214', fixture: true }, ctx);
      expect(result.ok).toBe(true);
    }
  });

  it('always reports the license status so the UI can show the unlicensed state', async () => {
    expect(await call('getLicenseStatus', {}, { license: INACTIVE })).toMatchObject({ ok: true, license: { licensed: false, state: 'inactive' } });
    expect(await call('getLicenseStatus', {}, { license: TRIAL })).toMatchObject({ ok: true, license: { licensed: true, state: 'trial' } });
    expect(await call('getLicenseStatus', {}, {})).toMatchObject({ ok: true, license: { licensed: true, state: 'development' } });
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
