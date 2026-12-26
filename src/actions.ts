import { parseInput } from './app/input';
import { resolveClient, runNamedAction } from './app/service';
import type { ActionResult } from './domain/types';
import { ShipGateError } from './domain/types';
import { isLicensed, unlicensedError } from './license.js';

async function dispatch(action: string, payload: unknown, context?: unknown): Promise<ActionResult> {
  try {
    if (!isLicensed(context)) {
      return { ok: false, action, issueKey: null, dataSource: null, summary: unlicensedError().message, error: unlicensedError() };
    }
    const input = parseInput(payload, context);
    if (!input.issueKey) {
      return {
        ok: false,
        action,
        issueKey: null,
        dataSource: null,
        summary: 'ShipGate needs an issue key such as PAY-214.',
        error: { code: 'BAD_ISSUE_KEY', message: 'Pass issueKey or open the action from a Jira issue.' },
      };
    }
    const resolved = await resolveClient({
      fixture: input.fixture,
      nowIso: input.nowIso ?? undefined,
      cloudId: input.cloudId ?? undefined,
      runbookPageId: input.runbookPageId ?? undefined,
      maxDepth: input.maxDepth ?? undefined,
    });
    return runNamedAction(resolved.client, action, input.issueKey, resolved.options);
  } catch (error) {
    const coded = error instanceof ShipGateError ? error : null;
    return {
      ok: false,
      action,
      issueKey: null,
      dataSource: null,
      summary: coded?.message ?? 'ShipGate could not run this action.',
      error: {
        code: coded?.code ?? 'ACTION_FAILED',
        message: coded?.message ?? (error instanceof Error ? error.message : 'Unknown error'),
      },
    };
  }
}

export const evaluateReleaseReadiness = (payload: unknown, context?: unknown) =>
  dispatch('evaluate-release-readiness', payload, context);

export const traceBlastRadius = (payload: unknown, context?: unknown) =>
  dispatch('trace-blast-radius', payload, context);

export const draftRollbackChecklist = (payload: unknown, context?: unknown) =>
  dispatch('draft-rollback-checklist', payload, context);

export const checkRunbookDrift = (payload: unknown, context?: unknown) =>
  dispatch('check-runbook-drift', payload, context);
