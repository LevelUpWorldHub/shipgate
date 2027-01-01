import Resolver from '@forge/resolver';
import { parseInput } from './app/input';
import { getAssessment, getBoard, resolveClient, runNamedAction } from './app/service';
import { ShipGateError } from './domain/types';
import { isLicensed, readLicense, unlicensedError } from './license.js';

const resolver = new Resolver();

resolver.define('getReleaseAssessment', async (req) => {
  try {
    if (!isLicensed(req.context)) return { ok: false, license: readLicense(req.context), error: unlicensedError() };
    const input = parseInput({ ...(req.payload ?? {}), fixture: req.payload?.fixture }, req.context);
    const issueKey =
      input.issueKey ??
      (typeof req.context?.extension?.issue?.key === 'string' ? req.context.extension.issue.key : null);
    if (!issueKey) {
      return { ok: false, error: { code: 'BAD_ISSUE_KEY', message: 'Open ShipGate from a Jira issue.' } };
    }
    const resolved = await resolveClient({
      fixture: input.fixture,
      nowIso: input.nowIso ?? undefined,
      cloudId: input.cloudId ?? req.context?.cloudId,
      maxDepth: input.maxDepth ?? undefined,
    });
    const assessment = await getAssessment(resolved.client, issueKey, resolved.options);
    return { ok: true, assessment };
  } catch (error) {
    return { ok: false, error: publicError(error) };
  }
});

resolver.define('getProjectBoard', async (req) => {
  try {
    if (!isLicensed(req.context)) return { ok: false, license: readLicense(req.context), error: unlicensedError() };
    const input = parseInput(req.payload ?? {}, req.context);
    const projectKey =
      input.projectKey ??
      (typeof req.context?.extension?.project?.key === 'string' ? req.context.extension.project.key : null);
    if (!projectKey) {
      return { ok: false, error: { code: 'BAD_PROJECT_KEY', message: 'Open ShipGate from a Jira project.' } };
    }
    const resolved = await resolveClient({
      fixture: input.fixture,
      nowIso: input.nowIso ?? undefined,
      cloudId: input.cloudId ?? req.context?.cloudId,
    });
    const { board, assessments } = await getBoard(resolved.client, projectKey, resolved.options);
    return { ok: true, board, assessments };
  } catch (error) {
    return { ok: false, error: publicError(error) };
  }
});

resolver.define('runShipgateAction', async (req) => {
  try {
    if (!isLicensed(req.context)) {
      return { ok: false, action: typeof req.payload?.action === 'string' ? req.payload.action : 'evaluate-release-readiness', issueKey: null, dataSource: null, summary: unlicensedError().message, license: readLicense(req.context), error: unlicensedError() };
    }
    const action = typeof req.payload?.action === 'string' ? req.payload.action : 'evaluate-release-readiness';
    const input = parseInput(req.payload ?? {}, req.context);
    if (!input.issueKey) {
      return { ok: false, error: { code: 'BAD_ISSUE_KEY', message: 'Choose an issue first.' } };
    }
    const resolved = await resolveClient({
      fixture: input.fixture,
      nowIso: input.nowIso ?? undefined,
      cloudId: input.cloudId ?? req.context?.cloudId,
      runbookPageId: input.runbookPageId ?? undefined,
      maxDepth: input.maxDepth ?? undefined,
    });
    const result = await runNamedAction(resolved.client, action, input.issueKey, resolved.options);
    return result;
  } catch (error) {
    return { ok: false, error: publicError(error) };
  }
});

// Always available, even when unlicensed, so the UI can show the license state.
resolver.define('getLicenseStatus', async (req) => ({ ok: true, license: readLicense(req.context) }));

export const handler = resolver.getDefinitions();

function publicError(error: unknown): { code: string; message: string } {
  if (error instanceof ShipGateError) return { code: error.code, message: error.message };
  return {
    code: 'RESOLVER_FAILED',
    message: error instanceof Error ? error.message : 'ShipGate failed before it could score this release.',
  };
}
