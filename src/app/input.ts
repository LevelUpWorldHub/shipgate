import { assertIssueKey, assertPageId, assertProjectKey } from '../domain/guards';
import { ShipGateError } from '../domain/types';
import { MAX_BLAST_DEPTH } from '../engine/rules';

export interface ParsedInput {
  issueKey: string | null;
  projectKey: string | null;
  releaseVersion: string | null;
  runbookPageId: string | null;
  maxDepth: number | null;
  fixture: boolean;
  nowIso: string | null;
  cloudId: string | null;
}

export function parseInput(payload: unknown, context?: unknown): ParsedInput {
  const body = asRecord(payload) ?? {};
  const ctx = asRecord(body.context) ?? asRecord(context) ?? {};
  const jira = asRecord(ctx.jira);
  const extension = asRecord(asRecord(ctx.extension)?.issue) ?? asRecord(asRecord(context)?.extension);
  const extensionIssue = asRecord(asRecord(extension)?.issue) ?? asRecord(asRecord(asRecord(context)?.extension)?.issue);
  const fromUrl = readIssueKeyFromUrl(str(jira?.url));
  const rawKey = firstString(body.issueKey, jira?.issueKey, extensionIssue?.key);
  if (typeof body.issueKey === 'number' || typeof jira?.issueKey === 'number') {
    throw new ShipGateError('BAD_ISSUE_KEY', 'ShipGate needs an issue key such as PAY-214, not a numeric id.');
  }
  const issueKey = rawKey ? assertIssueKey(rawKey) : fromUrl;
  const projectFromPayload = firstString(body.projectKey, asRecord(ctx.jira)?.projectKey, extensionIssue ? null : null);
  const extensionProject = asRecord(asRecord(asRecord(context)?.extension)?.project);
  const projectKeyRaw = projectFromPayload ?? str(extensionProject?.key) ?? (issueKey ? issueKey.split('-')[0] : null);
  // The Forge invocation context is trusted. Payload values are used only when it has no cloud id
  // (some Rovo actions include the app context only in payload.context).
  const forgeContext = asRecord(context);
  const cloud = firstString(
    forgeContext?.cloudId,
    asRecord(forgeContext?.extension)?.cloudId,
    asRecord(body.context)?.cloudId,
    body.cloudId,
  );
  return {
    issueKey,
    projectKey: projectKeyRaw ? assertProjectKey(projectKeyRaw) : null,
    releaseVersion: str(body.releaseVersion),
    runbookPageId: str(body.runbookPageId) ? assertPageId(String(body.runbookPageId)) : null,
    maxDepth: readDepth(body.maxDepth),
    fixture: body.fixture === true || body.fixture === 'true',
    nowIso: body.fixture === true ? str(body.nowIso) : null,
    cloudId: cloud,
  };
}

function readDepth(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const depth = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(depth) || depth < 0 || depth > MAX_BLAST_DEPTH) {
    throw new ShipGateError('BAD_DEPTH', `maxDepth must be an integer from 0 to ${MAX_BLAST_DEPTH}.`);
  }
  return depth;
}

function readIssueKeyFromUrl(url: string | null): string | null {
  if (!url) return null;
  const match = url.match(/\/browse\/([A-Z][A-Z0-9]+-\d+)/);
  return match ? match[1] : null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
