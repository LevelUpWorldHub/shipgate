import { baselinesFromSnapshot, normalizeProject } from './normalize.js';
import { collectLinkedIssues, RESTRICTED_LINKED_ISSUE, transformLinked } from './linked.js';
import { fallbackExplanation, fixSummary } from './fallback.js';
import { applyGraphSignals, detectRisks } from './risks.js';
import { explainRisks } from './grok.js';
import { approveProposal, dismissProposal, syncProposals } from './proposals.js';
import { buildOperations } from './plans.js';
import { renderDigest } from './digest.js';
import { sanitizeThresholds } from './thresholds.js';
import { normalizeProjectKey, normalizeSpaceKey, projectKeyFromIssueKey, requireProjectKey } from './ids.js';
import { shouldRescan } from './time.js';

function allowedAccountIds(snapshot, risks) {
  const ids = new Set();
  for (const issue of snapshot?.issues || []) {
    if (issue.assigneeAccountId) ids.add(issue.assigneeAccountId);
  }
  for (const risk of risks) {
    if (risk.suggestedFix?.accountId) ids.add(risk.suggestedFix.accountId);
    if (risk.assigneeAccountId) ids.add(risk.assigneeAccountId);
  }
  return [...ids];
}

export async function runScan({ projectKey, deps, now = new Date().toISOString(), force = false }) {
  const key = requireProjectKey(projectKey);
  const started = Date.now();
  const config = await deps.store.getConfig();
  const thresholds = sanitizeThresholds({ ...config.thresholds, ...deps.thresholds });
  const previous = await deps.store.getSnapshot(key);
  if (!force && previous?.scannedAt && !shouldRescan(previous.scannedAt, now, deps.debounceMs)) {
    return { ok: true, skipped: true, reason: 'debounced', snapshot: previous };
  }
  try {
    const raw = await deps.jira.loadProject(key);
    if (raw?.storyPointFieldId && raw.storyPointFieldId !== config.storyPointFieldId) {
      config.storyPointFieldId = raw.storyPointFieldId;
      await deps.store.saveConfig(config);
    }
    const snapshot = normalizeProject(raw);
    const baselines = await deps.store.getBaselines(key);
    let risks = detectRisks(snapshot, { now, thresholds, baselines });
    let graph = { ok: false, skipped: true, reason: 'Teamwork Graph was not called' };
    if (deps.graph?.enrich) {
      try {
        graph = await deps.graph.enrich(snapshot, { overloadCount: thresholds.graphOverloadCount });
        risks = applyGraphSignals(risks, snapshot, graph);
      } catch (error) {
        graph = { ok: false, error: error.message, assignees: {}, delivery: [] };
      }
    }
    const issueKeys = snapshot.issues.map((issue) => issue.key);
    // The model never receives cross-project linked-issue details. Those details are
    // resolved separately for each reader when the stored scan is viewed.
    const storageRisks = transformLinked(risks, key, { mode: 'storage' });
    const modelRisks = transformLinked(risks, key, { mode: 'shared' });
    const explained = await explainRisks({
      risks: modelRisks,
      context: {
        projectKey: key,
        sprint: snapshot.sprint,
        allowedIssueKeys: issueKeys,
        allowedAccountIds: allowedAccountIds(snapshot, risks),
      },
      env: deps.env || {},
      fetchImpl: deps.fetchImpl,
      now,
      timeoutMs: deps.grokTimeoutMs,
      retries: deps.grokRetries,
    });
    // Linked blockers may be outside this sprint or project. Never propose commenting on them.
    const allowedIssues = new Set(issueKeys);
    const explanations = explained.explanations.map((item) => {
      const fix = item.fix;
      if (!fix || fix.kind !== 'unblock') return item;
      const before = Array.isArray(fix.blockerKeys) ? fix.blockerKeys : [];
      const after = before.filter((blocker) => allowedIssues.has(blocker));
      if (Array.isArray(fix.blockerKeys) && before.length === after.length) return item;
      const filtered = { ...fix, blockerKeys: after };
      const risk = risks.find((entry) => entry.id === item.riskId);
      return { ...item, fix: filtered, fixSummary: fixSummary(filtered, risk) };
    });
    explained.explanations = explanations.map((item) => {
      const risk = storageRisks.find((entry) => entry.id === item.riskId);
      const graphTitles = risks.find((entry) => entry.id === item.riskId)?.evidence?.titles;
      if (!risk || !(risk.evidence?.blockers?.some((blocker) => blocker?.crossProject) || graphTitles?.length)) return item;
      const base = fallbackExplanation(risk);
      if (!risk.evidence?.blockers?.some((blocker) => blocker?.crossProject)) {
        return { ...item, explanation: base.explanation, fix: base.fix, fixSummary: base.fixSummary };
      }
      const fix = item.fix ? { ...item.fix } : { ...base.fix };
      if (fix.kind === 'unblock') fix.rationale = risk.suggestedFix?.rationale || base.fix.rationale;
      else {
        fix.rationale = 'Review ' + risk.issueKey + ' with the team.';
        delete fix.text;
      }
      return { ...item, explanation: base.explanation, fix, fixSummary: fixSummary(fix, risk) };
    });
    const storedExplanations = explained.explanations;
    const scanRisks = storageRisks.map((risk) => {
      if (risk.suggestedFix?.kind !== 'unblock') return risk;
      const before = Array.isArray(risk.suggestedFix.blockerKeys) ? risk.suggestedFix.blockerKeys : [];
      return { ...risk, suggestedFix: { ...risk.suggestedFix, blockerKeys: before.filter((blocker) => allowedIssues.has(blocker)) } };
    });
    const proposals = transformLinked(syncProposals(
      await deps.store.listProposals(key),
      scanRisks,
      storedExplanations,
      now,
    ), key, { mode: 'storage' });
    const byRisk = new Map(explained.explanations.map((item) => [item.riskId, item]));
    const storedRisks = transformLinked(storageRisks.map((risk) => ({
      ...risk,
      explanation: byRisk.get(risk.id)?.explanation || '',
      fixSummary: byRisk.get(risk.id)?.fixSummary || '',
    })), key, { mode: 'storage' });
    // Remove legacy confidential details from audit history before replacing the snapshot
    // that identifies those details.
    const previousProposals = await deps.store.listProposals(key);
    const migrationLinks = collectLinkedIssues({ previous, previousProposals, risks }, key);
    if (migrationLinks.size && typeof deps.store.listAudit === 'function' && typeof deps.store.saveAudit === 'function') {
      const oldAudit = await deps.store.listAudit(key);
      const cleanAudit = transformLinked(oldAudit, key, { mode: 'shared', links: migrationLinks });
      if (JSON.stringify(oldAudit) !== JSON.stringify(cleanAudit)) await deps.store.saveAudit(key, cleanAudit);
    }
    if (migrationLinks.size) {
      const oldStatus = await deps.store.getStatus();
      const cleanStatus = transformLinked(oldStatus || {}, key, { mode: 'shared', links: migrationLinks });
      if (JSON.stringify(oldStatus || {}) !== JSON.stringify(cleanStatus)) await deps.store.mergeStatus(cleanStatus);
    }

    await deps.store.saveProposals(key, proposals);
    await deps.store.saveBaselines(key, baselinesFromSnapshot(snapshot));
    const record = {
      projectKey: key,
      scannedAt: now,
      source: explained.source,
      model: explained.model,
      sprint: snapshot.sprint,
      risks: storedRisks,
      graph: { ok: graph.ok, error: graph.error || null, errors: graph.errors || [] },
    };
    await deps.store.saveSnapshot(key, record);
    const status = await deps.store.mergeStatus({
      lastScanAt: now,
      lastScanOk: true,
      lastError: null,
      lastDurationMs: Date.now() - started,
      lastProjectKey: key,
      grok: {
        configured: Boolean(deps.env?.XAI_API_KEY),
        lastSource: explained.source,
        lastModel: explained.model,
        lastError: explained.error || null,
      },
      graph: { lastOk: Boolean(graph.ok), lastError: graph.error || graph.errors?.[0] || null },
      openRisks: risks.length,
      pendingApprovals: proposals.filter((proposal) => proposal.status === 'pending').length,
    });
    await deps.store.appendAudit(key, {
      at: now,
      actor: 'sentinel',
      action: 'scan',
      outcome: 'ok',
      detail: `${risks.length} risks via ${explained.source}`,
    });
    return { ok: true, risks: storedRisks, proposals, explained, graph, snapshot, status };
  } catch (error) {
    await deps.store.mergeStatus({
      lastScanAt: now,
      lastScanOk: false,
      lastError: error.message,
      lastDurationMs: Date.now() - started,
      lastProjectKey: key,
    });
    await deps.store.appendAudit(key, {
      at: now,
      actor: 'sentinel',
      action: 'scan',
      outcome: 'error',
      detail: error.message,
    });
    return { ok: false, error: error.message };
  }
}

export const APPLY_LOCK_SECONDS = 120;

function operationSignature(operation) {
  return JSON.stringify(operation);
}

function sameOperationTarget(signature, operation) {
  try {
    const previous = JSON.parse(signature);
    if (!previous || previous.op !== operation.op) return false;
    for (const field of ['issueKey', 'projectKey', 'parentKey', 'accountId', 'value', 'storyPoints']) {
      if (previous[field] !== operation[field]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function decideAndApply({ projectKey, proposalId, decision, actor = 'user', deps, now = new Date().toISOString() }) {
  const key = requireProjectKey(projectKey);
  if (decision !== 'approve' && decision !== 'dismiss') return { ok: false, error: 'Choose approve or dismiss.' };
  const lockName = `decide:${key}:${proposalId}`;
  // One decision per proposal at a time. Without this, concurrent approvals each read
  // "pending" and each write to Jira.
  const locked = typeof deps.store.acquireLock === 'function'
    ? await deps.store.acquireLock(lockName, APPLY_LOCK_SECONDS)
    : true;
  if (!locked) {
    return { ok: false, busy: true, error: 'This proposal is already being applied. Refresh in a moment.' };
  }
  try {
    return await decideLocked({ key, proposalId, decision, actor, deps, now });
  } finally {
    if (typeof deps.store.releaseLock === 'function') await deps.store.releaseLock(lockName);
  }
}

async function decideLocked({ key, proposalId, decision, actor, deps, now }) {
  // Re-read inside the lock so a decision that already landed is never repeated.
  const proposals = await deps.store.listProposals(key);
  const current = proposals.find((proposal) => proposal.id === proposalId);
  if (!current) return { ok: false, error: 'That proposal is not on this project.' };
  const completed = Array.isArray(current.completedOps) ? current.completedOps : [];
  try {
    if (decision === 'dismiss') {
      const updated = dismissProposal(current, actor, now);
      await deps.store.putProposal(key, updated);
      await deps.store.appendAudit(key, {
        at: now, actor, action: 'dismiss', outcome: 'ok', proposalId, issueKey: updated.issueKey, detail: updated.title,
      });
      return { ok: true, proposal: updated };
    }
    const approved = approveProposal(current, actor, now);
    // Read the current sprint as the approving principal for every fix kind.
    // This also covers proposals stored before these checks existed.
    const live = normalizeProject({ ...(await deps.jira.loadProject(key)), projectKey: key });
    const allowedIssueKeys = live.issues.map((issue) => issue.key);
    const target = approved.fix?.issueKey || approved.issueKey;
    // A rescope that already removed its own issue can finish its remaining comment on retry.
    const removedFromSprint = approved.fix?.kind === 'rescope'
      && completed.some((entry) => entry?.signature === operationSignature({ op: 'backlog', issueKey: target }))
      ? target : null;
    // Validate the stored proposal before changing any of its descriptive text.
    const originalOperations = buildOperations(approved, { allowedIssueKeys, projectKey: key, removedFromSprint });
    const currentSnapshot = await deps.store.getSnapshot(key);
    const knownLinks = collectLinkedIssues({ proposal: approved, risks: currentSnapshot?.risks || [] }, key);
    const relevantLinks = new Map([...knownLinks].filter(([id, link]) => {
      const own = collectLinkedIssues(approved, key);
      if (own.has(id)) return true;
      const text = JSON.stringify(approved).toLowerCase();
      return text.includes(id.toLowerCase()) || [...link.summaries].some((summary) => text.includes(summary.toLowerCase()))
        || (currentSnapshot?.risks || []).some((risk) => risk.id === approved.riskId && collectLinkedIssues(risk, key).has(id));
    }));
    const hasGraphTitles = typeof approved.riskId === 'string' && approved.riskId.startsWith('overloaded:graph:');
    // Jira comments are visible to every reader of the target issue.
    const operations = originalOperations.map((operation, index) => {
      if (!relevantLinks.size && !hasGraphTitles) return operation;
      const safe = { ...operation };
      const target = approved.issueKey && approved.issueKey === operation.issueKey ? operation.issueKey : (approved.fix?.issueKey || approved.issueKey);
      if (operation.op === 'comment') {
        safe.text = relevantLinks.size
          ? 'Sprint Sentinel applied an approved fix on ' + target + '. The fix involved a ' + RESTRICTED_LINKED_ISSUE + '.'
          : 'Sprint Sentinel applied an approved fix on ' + target + '.';
        if (index > 0 && operation.op === 'comment') {
          safe.text = 'Sprint Sentinel applied an approved fix. Review this issue with the team.';
        }
      }
      if (operation.op === 'create-subtask') {
        safe.summary = 'Split from ' + operation.parentKey;
        safe.description = 'Split approved work from ' + operation.parentKey + '.';
      }
      return safe;
    });
    const results = [];
    try {
      for (let index = 0; index < operations.length; index += 1) {
        const operation = operations[index];
        const signature = operationSignature(operation);
        const originalSignature = operationSignature(originalOperations[index]);
        // A retry after a partial failure skips the writes that already landed.
        const redactedWrite = signature !== originalSignature;
        const done = completed.find((entry) => entry.index === index
          && (entry.signature === signature || entry.signature === originalSignature
            || ((redactedWrite || (typeof entry.signature === 'string'
              && (entry.signature.includes('Sprint Sentinel applied an approved fix')
                || entry.signature.includes('Split approved work from'))))
              && sameOperationTarget(entry.signature, operation))));
        if (done) {
          results.push(done.result);
          continue;
        }
        const result = await deps.jira.execute(operation);
        const safeResult = redactedWrite && result && typeof result === 'object'
          ? { op: operation.op, ok: true, ...(result.issueKey && projectKeyFromIssueKey(result.issueKey) === key ? { issueKey: result.issueKey } : {}) }
          : result;
        results.push(safeResult);
        completed.push({ index, signature, result: safeResult });
      }
    } catch (error) {
      error.completedOps = completed;
      throw error;
    }
    const applied = { ...approved, status: 'applied', appliedAt: now, results };
    delete applied.completedOps;
    await deps.store.putProposal(key, applied);
    await deps.store.appendAudit(key, {
      at: now,
      actor,
      action: 'apply',
      outcome: 'ok',
      proposalId,
      issueKey: applied.issueKey,
      detail: `${applied.fix?.kind || 'fix'} on ${applied.issueKey}`,
    });
    return { ok: true, proposal: applied, results };
  } catch (error) {
    const alreadyDecided = current.status === 'applied' || current.status === 'dismissed';
    if (decision !== 'approve' || alreadyDecided) {
      await deps.store.appendAudit(key, {
        at: now, actor, action: decision === 'dismiss' ? 'dismiss' : 'apply', outcome: 'error', proposalId, detail: error.message,
      });
      return { ok: false, error: error.message };
    }
    const failed = {
      ...current,
      status: 'failed',
      lastError: error.message,
      updatedAt: now,
      completedOps: error.completedOps || completed,
    };
    await deps.store.putProposal(key, failed);
    await deps.store.appendAudit(key, {
      at: now, actor, action: 'apply', outcome: 'error', proposalId, detail: error.message,
    });
    return { ok: false, error: error.message, proposal: failed };
  }
}

export async function writeDigest({ deps, now = new Date().toISOString(), projectKeys, adminAccountId }) {
  const config = await deps.store.getConfig();
  const keys = (projectKeys && projectKeys.length ? projectKeys : config.projects).map(normalizeProjectKey).filter(Boolean);
  if (!config.spaceKey) {
    const status = await deps.store.mergeStatus({
      digest: { lastAt: now, lastError: 'Set a Confluence space key before writing the digest.', lastPageId: null },
    });
    return { ok: false, error: status.digest.lastError, status };
  }
  const projects = [];
  for (const projectKey of keys) {
    const snapshot = await deps.store.getSnapshot(projectKey);
    projects.push({
      projectKey,
      sprint: snapshot?.sprint || null,
      risks: snapshot?.risks || [],
    });
  }
  const readerAccountId = adminAccountId || (typeof config.graphDigestAdmin === 'string' ? config.graphDigestAdmin : null);
  const status = await deps.store.getStatus();
  const rendered = renderDigest({ projects, now, status });
  try {
    const page = await deps.confluence.upsertDailyPage({
      spaceKey: config.spaceKey,
      title: rendered.title,
      storage: rendered.storage,
    });
    let graphIngest = { ok: false, skipped: true };
    if (deps.graph?.ingest && page?.url) {
      try {
        graphIngest = await deps.graph.ingest({
          id: `sprint-sentinel-${rendered.title.slice(-10)}`,
          title: rendered.title,
          text: rendered.text,
          url: page.url,
          now,
          readerAccountId,
          ...(adminAccountId ? { currentUserAccountId: adminAccountId } : {}),
        });
      } catch (error) {
        graphIngest = { ok: false, error: error.message };
      }
    }
    const next = await deps.store.mergeStatus({
      digest: {
        lastAt: now,
        lastError: graphIngest.error || null,
        lastPageId: page.id,
        title: rendered.title,
        url: page.url,
        readerAccountId: graphIngest.adminVerificationFailed ? null : readerAccountId,
        graphIngest,
      },
    });
    for (const projectKey of keys) {
      await deps.store.appendAudit(projectKey, {
        at: now,
        actor: 'sentinel',
        action: 'digest',
        outcome: 'ok',
        detail: page.url || rendered.title,
      });
    }
    return { ok: true, page, graphIngest, status: next, rendered };
  } catch (error) {
    const next = await deps.store.mergeStatus({
      digest: { lastAt: now, lastError: error.message },
    });
    return { ok: false, error: error.message, status: next };
  }
}

export async function setWatch({ store, projectKey, watch }) {
  const key = requireProjectKey(projectKey);
  const config = await store.getConfig();
  const projects = new Set(config.projects || []);
  if (watch) projects.add(key);
  else projects.delete(key);
  return store.saveConfig({ ...config, projects: [...projects] });
}

export async function saveSettings({ store, spaceKey, thresholds, siteUrl }) {
  const config = await store.getConfig();
  return store.saveConfig({
    ...config,
    spaceKey: normalizeSpaceKey(spaceKey ?? config.spaceKey),
    // Omitted fields keep their saved value. A blank field resets to the default.
    thresholds: sanitizeThresholds({
      ...config.thresholds,
      ...Object.fromEntries(Object.entries(thresholds || {}).filter(([, value]) => value !== undefined)),
    }),
    siteUrl: siteUrl || config.siteUrl || '',
  });
}

export function pendingFor(proposals, issueKey) {
  return (proposals || []).filter((proposal) => {
    if (proposal.status !== 'pending' && proposal.status !== 'failed') return false;
    if (!issueKey) return true;
    return proposal.issueKey === issueKey || (proposal.fix?.blockerKeys || []).includes(issueKey);
  });
}
