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
  const cloud = resolveCloudId(body, asRecord(context));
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

function ariText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  const record = asRecord(value);
  if (record && typeof record.toString === 'function' && record.toString !== Object.prototype.toString) {
    return String(record);
  }
  return null;
}

function cloudFromAri(value: unknown): string | null {
  const text = ariText(value);
  if (!text) return null;
  const match = /^ari:cloud:(?:jira|jira-software|jira-core|jira-servicedesk|confluence|compass|platform)::site\/([A-Za-z0-9-]{1,80})$/.exec(text);
  return match ? match[1] : null;
}

function uniqueCloud(values: (string | null)[]): string | null {
  const unique = new Set(values.filter((value): value is string => value !== null));
  return unique.size === 1 ? [...unique][0] : null;
}

function cloudFromInstallation(installation: unknown): string | null {
  const contexts = asRecord(installation)?.contexts;
  if (!Array.isArray(contexts)) return null;
  const entries = contexts.map((entry) => {
    const record = asRecord(entry);
    return {
      cloud: firstString(record?.cloudId, cloudFromAri(entry)),
      jira: record?.resourceOwner === 'jira' || (ariText(entry)?.startsWith('ari:cloud:jira::site/') ?? false),
    };
  });
  const all = uniqueCloud(entries.map((entry) => entry.cloud));
  if (all) return all;
  // ShipGate reads Jira issues. Use the Jira site when a cross-product installation differs.
  return uniqueCloud(entries.filter((entry) => entry.jira).map((entry) => entry.cloud));
}

function siteOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

// Optional server-side JSON mapping from trusted site URLs to cloud ids.
function cloudFromSiteUrl(value: unknown): string | null {
  const origin = siteOrigin(value);
  const configured = process.env.SHIPGATE_SITE_CLOUD_IDS;
  if (!origin || !configured) return null;
  try {
    const mapping = asRecord(JSON.parse(configured));
    if (!mapping) return null;
    const matches: (string | null)[] = [];
    for (const [site, id] of Object.entries(mapping)) {
      if (siteOrigin(site) !== origin) continue;
      if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(id)) return null;
      matches.push(id);
    }
    return uniqueCloud(matches);
  } catch {
    return null;
  }
}

function resolveCloudId(body: Record<string, unknown>, forgeContext: Record<string, unknown> | null): string | null {
  // Only the Forge invocation context (the second argument or resolver req.context) is trusted.
  const extension = asRecord(forgeContext?.extension);
  const installed = cloudFromAri(forgeContext?.installContext);
  const trusted = firstString(
    forgeContext?.cloudId,
    extension?.cloudId,
    installed,
    cloudFromInstallation(forgeContext?.installation),
    cloudFromSiteUrl(forgeContext?.siteUrl),
    cloudFromSiteUrl(extension?.siteUrl),
  );
  for (const supplied of [body.cloudId, asRecord(body.context)?.cloudId]) {
    if (supplied === undefined || supplied === null) continue;
    if (!trusted) {
      throw new ShipGateError(
        'BAD_CLOUD_ID',
        'ShipGate cannot verify cloudId because the Forge context does not identify a site. Open ShipGate from Atlassian and try again.',
      );
    }
    if (typeof supplied !== 'string' || supplied !== trusted) {
      throw new ShipGateError('BAD_CLOUD_ID', 'The supplied cloudId does not match the trusted Forge context.');
    }
  }
  return trusted;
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
