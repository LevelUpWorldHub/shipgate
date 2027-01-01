import { afterEach, describe, expect, it, vi } from 'vitest';
import * as actions from '../src/actions';
import { parseInput } from '../src/app/input';

const license = { active: true, type: 'COMMERCIAL' };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('cloud id resolution', () => {
  it('uses the Forge context and accepts matching payload cloud ids', () => {
    expect(parseInput(
      { issueKey: 'PAY-1', cloudId: 'forge-cloud', context: { cloudId: 'forge-cloud' } },
      { cloudId: 'forge-cloud' },
    ).cloudId).toBe('forge-cloud');
    expect(parseInput({ issueKey: 'PAY-1' }, { cloudId: 'forge-cloud' }).cloudId).toBe('forge-cloud');
  });

  it('uses the cloud id in the Forge context extension', () => {
    expect(parseInput({ cloudId: 'extension-cloud' }, { extension: { cloudId: 'extension-cloud' } }).cloudId).toBe('extension-cloud');
  });

  it('rejects payload cloud ids that differ from the trusted context', () => {
    for (const payload of [
      { cloudId: 'payload-cloud' },
      { context: { cloudId: 'payload-cloud' } },
      { cloudId: 'forge-cloud', context: { cloudId: 'payload-cloud' } },
      { cloudId: 'payload-cloud', context: { cloudId: 'forge-cloud' } },
      { cloudId: 42 },
      { cloudId: ['forge-cloud'] },
      { cloudId: { cloudId: 'forge-cloud' } },
      { cloudId: '' },
    ]) {
      expect(() => parseInput(payload, { cloudId: 'forge-cloud' })).toThrow(/cloudId does not match/);
    }
  });

  it('rejects spoofed payload cloud ids when there is no trusted context', () => {
    for (const context of [undefined, null, {}, { accountId: 'user' }]) {
      for (const payload of [
        { cloudId: 'spoofed-cloud' },
        { context: { cloudId: 'spoofed-cloud' } },
        { cloudId: 'spoofed-cloud', context: { cloudId: 'spoofed-cloud' } },
        { context: { cloudId: 'spoofed-cloud', installContext: 'ari:cloud:jira::site/spoofed-cloud' } },
        {
          cloudId: 'spoofed-cloud',
          installContext: 'ari:cloud:jira::site/spoofed-cloud',
          installation: { contexts: [{ cloudId: 'spoofed-cloud' }] },
          siteUrl: 'https://site.atlassian.net',
          fixture: true,
        },
      ]) {
        expect(() => parseInput(payload, context)).toThrow(/cannot verify cloudId/);
      }
    }
    expect(parseInput({}, {}).cloudId).toBeNull();
    expect(parseInput({ cloudId: null }).cloudId).toBeNull();
  });

  it.each([
    { installContext: 'ari:cloud:jira::site/action-cloud' },
    { installContext: 'ari:cloud:confluence::site/action-cloud' },
    { installation: { contexts: [{ cloudId: 'action-cloud' }] } },
    { installation: { contexts: [{ toString: (): string => 'ari:cloud:jira::site/action-cloud' }] } },
  ])('keeps Rovo actions working with trusted context %j', async (rovoContext) => {
    const context = { ...rovoContext, license };
    expect(parseInput({ issueKey: 'PAY-214' }, context).cloudId).toBe('action-cloud');
    for (const action of [
      actions.evaluateReleaseReadiness,
      actions.traceBlastRadius,
      actions.draftRollbackChecklist,
      actions.checkRunbookDrift,
    ]) {
      const result = await action(
        { issueKey: 'PAY-214', fixture: true, context: { cloudId: 'action-cloud', jira: { issueKey: 'PAY-214' } } },
        context,
      );
      expect(result.ok, JSON.stringify(result)).toBe(true);
    }
  });

  it('returns a clear error from every Rovo action for a spoofed cloud id', async () => {
    for (const action of [
      actions.evaluateReleaseReadiness,
      actions.traceBlastRadius,
      actions.draftRollbackChecklist,
      actions.checkRunbookDrift,
    ]) {
      const result = await action(
        { issueKey: 'PAY-214', fixture: true, context: { cloudId: 'spoofed-cloud' } },
        { license },
      );
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe('BAD_CLOUD_ID');
      expect(result.summary).toMatch(/cannot verify cloudId/);

      const mismatch = await action(
        { issueKey: 'PAY-214', fixture: true, cloudId: 'spoofed-cloud' },
        { license, installContext: 'ari:cloud:jira::site/action-cloud' },
      );
      expect(mismatch.ok).toBe(false);
      expect(mismatch.error?.code).toBe('BAD_CLOUD_ID');
    }
  });

  it('does not derive a cloud id from workspaces, malformed ARIs or ambiguous installations', () => {
    for (const context of [
      { installContext: 'ari:cloud:bitbucket::workspace/workspace-id' },
      { installContext: 'ari:cloud:jira::site/action-cloud/extra' },
      { installContext: 'ari:cloud:unknown::site/action-cloud' },
      { installation: { contexts: [{ cloudId: 'one' }, { cloudId: 'two' }] } },
      { siteUrl: 'https://site.atlassian.net' },
    ]) {
      expect(parseInput({}, context).cloudId).toBeNull();
      expect(() => parseInput({ cloudId: 'action-cloud' }, context)).toThrow(/cannot verify cloudId/);
    }
    expect(parseInput({}, {
      installation: {
        contexts: [
          { cloudId: 'confluence-cloud', resourceOwner: 'confluence' },
          { cloudId: 'jira-cloud', resourceOwner: 'jira' },
        ],
      },
    }).cloudId).toBe('jira-cloud');
  });

  it('maps only the trusted site URL through server configuration', () => {
    vi.stubEnv('SHIPGATE_SITE_CLOUD_IDS', JSON.stringify({ 'https://site.atlassian.net': 'mapped-cloud' }));
    const context = { siteUrl: 'https://site.atlassian.net' };
    expect(parseInput({ cloudId: 'mapped-cloud' }, context).cloudId).toBe('mapped-cloud');
    expect(() => parseInput({ cloudId: 'spoofed-cloud' }, context)).toThrow(/does not match/);
    expect(() => parseInput({ cloudId: 'mapped-cloud', siteUrl: 'https://site.atlassian.net' })).toThrow(/cannot verify cloudId/);
    vi.stubEnv('SHIPGATE_SITE_CLOUD_IDS', 'not json');
    expect(() => parseInput({ cloudId: 'mapped-cloud' }, context)).toThrow(/cannot verify cloudId/);
  });
});
