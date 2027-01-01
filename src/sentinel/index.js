import ResolverModule from '@forge/resolver';
const Resolver = typeof ResolverModule === 'function' ? ResolverModule : ResolverModule.default;
import { readConnectionEvent } from './lib/connection.js';
import {
  decideAndApply,
  pendingFor,
  runScan,
  saveSettings,
  setWatch,
  writeDigest,
} from './lib/engine.js';
import {
  normalizeIssueKey,
  normalizeProjectKey,
  projectKeyFromIssueEvent,
  projectKeyFromIssueKey,
} from './lib/ids.js';
import { shouldRescan } from './lib/time.js';
import { createRuntime } from './runtime/deps.js';
import { linkedDataForUser } from './runtime/linked.js';
import { collectLinkedIssues, transformLinked } from './lib/linked.js';
import {
  DENIED_ADMIN,
  DENIED_APP_ADMIN,
  DENIED_BROWSE,
  browsableProjects,
  canAdminister,
  canAdministerApp,
  canBrowseProject,
} from './runtime/access.js';
import { isLicensed, licenseContext, readLicense, UNLICENSED_MESSAGE } from '../license.js';

const resolver = new Resolver();

function cloudIdFrom(context) {
  return context?.cloudId || context?.extension?.cloudId || null;
}

function projectFromContext(context, payload) {
  return normalizeProjectKey(payload?.projectKey)
    || normalizeProjectKey(payload?.context?.jira?.projectKey)
    || normalizeProjectKey(context?.extension?.project?.key)
    || projectKeyFromIssueKey(payload?.issueKey)
    || projectKeyFromIssueKey(payload?.context?.jira?.issueKey)
    || projectKeyFromIssueKey(context?.extension?.issue?.key);
}

function issueFromContext(context, payload) {
  return normalizeIssueKey(payload?.issueKey)
    || normalizeIssueKey(payload?.context?.jira?.issueKey)
    || normalizeIssueKey(context?.extension?.issue?.key);
}

function actorFrom(context) {
  return context?.accountId || 'user';
}

function riskSummary(risk) {
  return {
    id: risk.id,
    type: risk.type,
    severity: risk.severity,
    issueKey: risk.issueKey || null,
    title: risk.title,
    explanation: risk.explanation || '',
    fixSummary: risk.fixSummary || '',
    fix: risk.suggestedFix || null,
  };
}

function issueSlice(view, issueKey) {
  return {
    ...view,
    issueKey,
    risks: (view.risks || []).filter((risk) => risk.issueKey === issueKey || (risk.evidence?.issueKeys || []).includes(issueKey)),
    proposals: pendingFor(view.proposals, issueKey),
  };
}

// Error messages can repeat content from a stored proposal or a Jira response.
async function decisionForUser(context, projectKey, runtime, result) {
  if (result.ok && !result.proposal) return result;
  const proposals = await runtime.store.listProposals(projectKey);
  const snapshot = await runtime.store.getSnapshot(projectKey);
  const visible = await linkedDataForUser(context, projectKey, {
    result,
    proposals,
    risks: snapshot?.risks || [],
  });
  return visible.result;
}

// Shared status can contain errors originating in another project's scan.
async function sharedStatusForUser(context, runtime, status) {
  const errors = [status?.lastError, status?.grok?.lastError, status?.graph?.lastError, status?.digest?.lastError];
  if (!errors.some(Boolean)) return status;
  const source = status?.lastProjectKey;
  if (!source) return status;
  const snapshot = await runtime.store.getSnapshot(source);
  if (!collectLinkedIssues(snapshot?.risks || [], source).size) return status;
  // Global status does not need live details, so redact these error messages for every reader.
  const links = collectLinkedIssues(snapshot.risks, source);
  return transformLinked(status, source, { mode: 'shared', links });
}

async function buildProjectView(projectKey, context) {
  const runtime = await createRuntime();
  const config = await runtime.store.getConfig();
  const status = await sharedStatusForUser(context, runtime, await runtime.store.getStatus());
  const snapshot = projectKey ? await runtime.store.getSnapshot(projectKey) : null;
  const proposals = projectKey ? await runtime.store.listProposals(projectKey) : [];
  const audit = projectKey ? await runtime.store.listAudit(projectKey) : [];
  const data = await linkedDataForUser(context, projectKey, {
    status,
    sprint: snapshot?.sprint || null,
    risks: snapshot?.risks || [],
    proposals: (proposals || []).filter((proposal) => proposal.status === 'pending' || proposal.status === 'failed'),
    audit: (audit || []).slice(0, 20),
    graph: snapshot?.graph || status?.graph || null,
  });
  return {
    projectKey,
    watched: Boolean(projectKey && (config.projects || []).includes(projectKey)),
    config: {
      spaceKey: config.spaceKey || '',
      thresholds: config.thresholds || {},
      // Only list watched projects the calling user can browse.
      projects: context ? await browsableProjects(context, config.projects || []) : config.projects || [],
    },
    status: data.status,
    sprint: data.sprint,
    scannedAt: snapshot?.scannedAt || null,
    source: snapshot?.source || status?.grok?.lastSource || null,
    risks: data.risks,
    proposals: data.proposals,
    audit: data.audit,
    graph: data.graph,
  };
}

resolver.define('getProjectView', async ({ payload, context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  const projectKey = projectFromContext(context, payload);
  if (!projectKey) throw new Error('Open Sprint Sentinel from a Jira project.');
  if (!(await canBrowseProject(context, projectKey))) throw new Error(DENIED_BROWSE);
  return buildProjectView(projectKey, context);
});

resolver.define('getIssueView', async ({ payload, context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  const projectKey = projectFromContext(context, payload);
  const issueKey = issueFromContext(context, payload);
  if (!projectKey || !issueKey) throw new Error('Open an issue to see its delivery risks.');
  if (!(await canBrowseProject(context, projectKey))) throw new Error(DENIED_BROWSE);
  return issueSlice(await buildProjectView(projectKey, context), issueKey);
});

resolver.define('getConfluenceView', async ({ context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  const runtime = await createRuntime();
  const config = await runtime.store.getConfig();
  const status = await sharedStatusForUser(context, runtime, await runtime.store.getStatus());
  const projects = [];
  for (const projectKey of await browsableProjects(context, config.projects || [])) {
    const snapshot = await runtime.store.getSnapshot(projectKey);
    projects.push({
      projectKey,
      scannedAt: snapshot?.scannedAt || null,
      openRisks: (snapshot?.risks || []).length,
    });
  }
  return {
    config: { spaceKey: config.spaceKey || '', projects: projects.map((item) => item.projectKey) },
    status,
    projects,
  };
});

resolver.define('scanNow', async ({ payload, context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  const projectKey = projectFromContext(context, payload);
  if (!projectKey) throw new Error('Choose a project before running a check.');
  if (!(await canBrowseProject(context, projectKey))) throw new Error(DENIED_BROWSE);
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  // Starting to watch a project changes app-wide config, so only an admin may do it.
  // A non-admin can still run a one-off check on a project they can browse.
  const watched = ((await runtime.store.getConfig()).projects || []).includes(projectKey);
  if (!watched && (await canAdminister(context, projectKey))) {
    await setWatch({ store: runtime.store, projectKey, watch: true });
  }
  const result = await runScan({ projectKey, deps: runtime, force: true });
  const view = await buildProjectView(projectKey, context);
  const issueKey = issueFromContext(context, payload);
  const body = issueKey ? issueSlice(view, issueKey) : view;
  if (result.ok) return { ...body, scanError: null };
  const safeError = await linkedDataForUser(context, projectKey, {
    error: result.error ?? null,
    risks: (await runtime.store.getSnapshot(projectKey))?.risks || [],
  });
  return { ...body, scanError: safeError.error };
});

resolver.define('setWatch', async ({ payload, context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  const projectKey = projectFromContext(context, payload);
  if (!projectKey) throw new Error('Choose a project to watch.');
  if (!(await canAdminister(context, projectKey))) throw new Error(DENIED_ADMIN);
  const runtime = await createRuntime();
  await setWatch({ store: runtime.store, projectKey, watch: Boolean(payload?.watch) });
  return buildProjectView(projectKey, context);
});

// Remember the verified global admin so scheduled digests and reconnections use the same restricted reader.
async function rememberDigestAdmin(runtime, context) {
  const config = await runtime.store.getConfig();
  if (config.graphDigestAdmin !== context.accountId) {
    await runtime.store.saveConfig({ ...config, graphDigestAdmin: context.accountId });
  }
}

resolver.define('saveSettings', async ({ payload, context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  if (!(await canAdministerApp(context))) throw new Error(DENIED_APP_ADMIN);
  const runtime = await createRuntime();
  await saveSettings({
    store: runtime.store,
    spaceKey: payload?.spaceKey,
    thresholds: {
      stalledInProgressDays: payload?.stalledInProgressDays,
      overloadIssueCount: payload?.overloadIssueCount,
    },
  });
  await rememberDigestAdmin(runtime, context);
  const projectKey = projectFromContext(context, payload);
  if (!projectKey) return { saved: true };
  if (!(await canBrowseProject(context, projectKey))) return { saved: true };
  return buildProjectView(projectKey, context);
});

resolver.define('decide', async ({ payload, context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  const projectKey = projectFromContext(context, payload);
  if (!projectKey || !payload?.proposalId) throw new Error('Choose a proposal to approve or dismiss.');
  if (!(await canBrowseProject(context, projectKey))) throw new Error(DENIED_BROWSE);
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  const result = await decisionForUser(context, projectKey, runtime, await decideAndApply({
    projectKey,
    proposalId: payload.proposalId,
    decision: payload.decision,
    actor: actorFrom(context),
    deps: runtime,
  }));
  const view = await buildProjectView(projectKey, context);
  const issueKey = issueFromContext(context, payload);
  const body = issueKey ? issueSlice(view, issueKey) : view;
  return { ...body, actionError: result.ok ? null : result.error };
});

resolver.define('writeDigest', async ({ payload, context }) => {
  if (!isLicensed(context)) throw new Error(UNLICENSED_MESSAGE);
  const projectKey = projectFromContext(context, payload);
  if (!(await canAdministerApp(context))) throw new Error(DENIED_APP_ADMIN);
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  if (payload?.spaceKey) {
    await saveSettings({ store: runtime.store, spaceKey: payload.spaceKey });
  }
  await rememberDigestAdmin(runtime, context);
  const result = await writeDigest({
    deps: runtime,
    projectKeys: projectKey ? [projectKey] : undefined,
    adminAccountId: context.accountId,
  });
  if (projectKey) {
    const view = await buildProjectView(projectKey, context);
    return { ...view, digestError: result.ok ? null : result.error };
  }
  const status = await sharedStatusForUser(context, runtime, await runtime.store.getStatus());
  const config = await runtime.store.getConfig();
  const visible = await browsableProjects(context, config.projects || []);
  return {
    status,
    config: { spaceKey: config.spaceKey || '', projects: visible },
    projects: visible.map((key) => ({ projectKey: key })),
    digestError: result.ok ? null : result.error,
  };
});

// Always available, even when unlicensed, so the UI can show the license state.
resolver.define('getLicenseStatus', async ({ context }) => ({ license: readLicense(context) }));

export const handler = resolver.getDefinitions();

export async function scheduledScan(event, context) {
  if (!isLicensed(licenseContext(event, context))) {
    console.warn('scheduledScan: skipped because the app license is inactive');
    return;
  }
  try {
    const runtime = await createRuntime();
    const config = await runtime.store.getConfig();
    if (!(config.projects || []).length) {
      await runtime.store.mergeStatus({
        lastScanAt: new Date().toISOString(),
        lastScanOk: true,
        lastError: null,
        idleReason: 'No projects are watched',
      });
      return;
    }
    for (const projectKey of config.projects) {
      await runScan({ projectKey, deps: runtime, force: true });
    }
  } catch (error) {
    console.error('scheduledScan failed', error);
  }
}

export async function scheduledDigest(event, context) {
  if (!isLicensed(licenseContext(event, context))) {
    console.warn('scheduledDigest: skipped because the app license is inactive');
    return;
  }
  try {
    const runtime = await createRuntime();
    await writeDigest({ deps: runtime });
  } catch (error) {
    console.error('scheduledDigest failed', error);
  }
}

export async function onIssueEvent(event, context) {
  // License is checked before any KVS read or write.
  if (!isLicensed(licenseContext(event, context))) {
    console.warn('onIssueEvent: skipped because the app license is inactive');
    return;
  }
  try {
    const projectKey = projectKeyFromIssueEvent(event);
    if (!projectKey) return;
    const runtime = await createRuntime({ cloudId: event?.context?.cloudId || event?.cloudId });
    const config = await runtime.store.getConfig();
    if (!(config.projects || []).includes(projectKey)) return;
    const snapshot = await runtime.store.getSnapshot(projectKey);
    const now = new Date().toISOString();
    if (snapshot?.scannedAt && !shouldRescan(snapshot.scannedAt, now)) {
      await runtime.store.appendAudit(projectKey, {
        at: now,
        actor: 'sentinel',
        action: 'scan',
        outcome: 'skipped',
        detail: 'Debounced after a recent check',
      });
      return;
    }
    await runScan({ projectKey, deps: runtime, force: true });
  } catch (error) {
    console.error('onIssueEvent failed', error);
  }
}

function requireConfirm(payload) {
  return payload?.confirm === true || payload?.confirm === 'true';
}

export async function actionScanProject(payload, context) {
  if (!isLicensed(context)) return { error: UNLICENSED_MESSAGE, licensed: false };
  const projectKey = projectFromContext(context, payload);
  if (!projectKey) return { error: 'Provide a project key such as PROJ.' };
  if (!(await canBrowseProject(context, projectKey))) return { error: DENIED_BROWSE };
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  const result = await runScan({ projectKey, deps: runtime, force: true });
  if (!result.ok) {
    const snapshot = await runtime.store.getSnapshot(projectKey);
    const visible = await linkedDataForUser(context, projectKey, { error: result.error ?? null, risks: snapshot?.risks || [] });
    return { error: visible.error, projectKey };
  }
  const visible = await linkedDataForUser(context, projectKey, { risks: result.risks || [], proposals: result.proposals || [] });
  return {
    projectKey,
    source: result.explained?.source || 'fallback',
    model: result.explained?.model || null,
    risks: (visible.risks || []).map(riskSummary),
    note: 'Nothing was changed. Ask the user to approve a proposal before calling approve-fix.',
  };
}

export async function actionExplainIssue(payload, context) {
  if (!isLicensed(context)) return { error: UNLICENSED_MESSAGE, licensed: false };
  const issueKey = issueFromContext(context, payload);
  const projectKey = projectFromContext(context, payload) || projectKeyFromIssueKey(issueKey);
  if (!projectKey || !issueKey) return { error: 'Provide an issue key such as PROJ-1.' };
  if (!(await canBrowseProject(context, projectKey))) return { error: DENIED_BROWSE };
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  let snapshot = await runtime.store.getSnapshot(projectKey);
  if (!snapshot?.scannedAt || shouldRescan(snapshot.scannedAt, new Date().toISOString())) {
    const result = await runScan({ projectKey, deps: runtime, force: true });
    if (!result.ok) {
      const visible = await linkedDataForUser(context, projectKey, { error: result.error ?? null, risks: snapshot?.risks || [] });
      return { error: visible.error };
    }
    snapshot = await runtime.store.getSnapshot(projectKey);
  }
  const visible = await linkedDataForUser(context, projectKey, { risks: snapshot?.risks || [] });
  const risks = (visible.risks || []).filter((risk) => risk.issueKey === issueKey || (risk.evidence?.issueKeys || []).includes(issueKey));
  return {
    issueKey,
    source: snapshot?.source || 'fallback',
    risks: risks.map(riskSummary),
    clear: risks.length === 0,
  };
}

export async function actionListPending(payload, context) {
  if (!isLicensed(context)) return { error: UNLICENSED_MESSAGE, licensed: false };
  const projectKey = projectFromContext(context, payload);
  if (!projectKey) return { error: 'Provide a project key such as PROJ.' };
  if (!(await canBrowseProject(context, projectKey))) return { error: DENIED_BROWSE };
  const runtime = await createRuntime();
  const proposals = await runtime.store.listProposals(projectKey);
  const snapshot = await runtime.store.getSnapshot(projectKey);
  const visible = await linkedDataForUser(context, projectKey, { proposals, risks: snapshot?.risks || [] });
  return {
    projectKey,
    proposals: pendingFor(visible.proposals).map((proposal) => ({
      id: proposal.id,
      status: proposal.status,
      severity: proposal.severity,
      issueKey: proposal.issueKey,
      title: proposal.title,
      fixSummary: proposal.fixSummary,
      kind: proposal.fix?.kind,
    })),
  };
}

export async function actionProjectHealth(payload, context) {
  if (!isLicensed(context)) return { error: UNLICENSED_MESSAGE, licensed: false };
  const projectKey = projectFromContext(context, payload);
  if (projectKey && !(await canBrowseProject(context, projectKey))) return { error: DENIED_BROWSE };
  const runtime = await createRuntime();
  const status = await sharedStatusForUser(context, runtime, await runtime.store.getStatus());
  const config = await runtime.store.getConfig();
  return {
    projectKey,
    watched: await browsableProjects(context, config.projects || []),
    spaceKey: config.spaceKey || '',
    grokConfigured: Boolean(process.env.XAI_API_KEY),
    model: process.env.XAI_MODEL || 'grok-4.7',
    status,
  };
}

export async function actionGraphContext(payload, context) {
  if (!isLicensed(context)) return { error: UNLICENSED_MESSAGE, licensed: false };
  const projectKey = projectFromContext(context, payload);
  if (!projectKey) return { error: 'Provide a project key such as PROJ.' };
  if (!(await canBrowseProject(context, projectKey))) return { error: DENIED_BROWSE };
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  const snapshot = await runtime.store.getSnapshot(projectKey);
  if (!snapshot) return { projectKey, graph: null, note: 'Run a check before asking for Teamwork Graph context.' };
  const visible = await linkedDataForUser(context, projectKey, { graph: snapshot.graph || null, risks: snapshot.risks || [] });
  return { projectKey, graph: visible.graph || null, source: snapshot.source };
}

export async function actionProposeFix(payload, context) {
  if (!isLicensed(context)) return { proposed: false, applied: false, error: UNLICENSED_MESSAGE, licensed: false };
  const projectKey = projectFromContext(context, payload);
  const riskId = payload?.riskId;
  if (!projectKey || !riskId) return { error: 'Provide a project key and a risk id from scan-project.' };
  if (!(await canBrowseProject(context, projectKey))) return { error: DENIED_BROWSE };
  const runtime = await createRuntime();
  const snapshot = await runtime.store.getSnapshot(projectKey);
  const proposals = await runtime.store.listProposals(projectKey);
  const visible = await linkedDataForUser(context, projectKey, { risks: snapshot?.risks || [], proposals });
  const risk = (visible.risks || []).find((item) => item.id === riskId);
  if (!risk) return { error: `No current risk ${riskId}. Run scan-project again.` };
  const existing = (visible.proposals || []).find((proposal) => proposal.riskId === riskId && (proposal.status === 'pending' || proposal.status === 'failed'));
  return {
    proposed: true,
    applied: false,
    proposalId: existing?.id || `proposal:${risk.id}`,
    title: risk.title,
    fixSummary: risk.fixSummary,
    note: 'This did not change Jira. The user must approve it in the Sprint Sentinel panel or explicitly confirm approve-fix.',
  };
}

export async function actionApproveFix(payload, context) {
  if (!isLicensed(context)) return { applied: false, error: UNLICENSED_MESSAGE, licensed: false };
  if (!requireConfirm(payload)) {
    return { applied: false, error: 'Refused. Ask the user to approve this exact proposal, then call again with confirm true.' };
  }
  const projectKey = projectFromContext(context, payload);
  if (!projectKey || !payload?.proposalId) return { applied: false, error: 'Provide the project key and proposal id.' };
  if (!(await canBrowseProject(context, projectKey))) return { applied: false, error: DENIED_BROWSE };
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  const result = await decisionForUser(context, projectKey, runtime, await decideAndApply({
    projectKey,
    proposalId: payload.proposalId,
    decision: 'approve',
    actor: actorFrom(context),
    deps: runtime,
  }));
  return {
    applied: Boolean(result.ok),
    error: result.error || null,
    proposal: result.proposal ? { id: result.proposal.id, status: result.proposal.status, issueKey: result.proposal.issueKey } : null,
  };
}

export async function actionDismissFix(payload, context) {
  if (!isLicensed(context)) return { dismissed: false, error: UNLICENSED_MESSAGE, licensed: false };
  if (!requireConfirm(payload)) {
    return { dismissed: false, error: 'Refused. Ask the user to dismiss this proposal, then call again with confirm true.' };
  }
  const projectKey = projectFromContext(context, payload);
  if (!projectKey || !payload?.proposalId) return { dismissed: false, error: 'Provide the project key and proposal id.' };
  if (!(await canBrowseProject(context, projectKey))) return { dismissed: false, error: DENIED_BROWSE };
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  const result = await decisionForUser(context, projectKey, runtime, await decideAndApply({
    projectKey,
    proposalId: payload.proposalId,
    decision: 'dismiss',
    actor: actorFrom(context),
    deps: runtime,
  }));
  return { dismissed: Boolean(result.ok), error: result.error || null };
}

export async function actionWriteDigest(payload, context) {
  if (!isLicensed(context)) return { written: false, error: UNLICENSED_MESSAGE, licensed: false };
  if (!requireConfirm(payload)) {
    return { written: false, error: 'Refused. Ask the user before publishing a Confluence page, then call again with confirm true.' };
  }
  if (!(await canAdministerApp(context))) return { written: false, error: DENIED_APP_ADMIN };
  const runtime = await createRuntime({ preferUser: true, cloudId: cloudIdFrom(context) });
  if (payload?.spaceKey) await saveSettings({ store: runtime.store, spaceKey: payload.spaceKey });
  await rememberDigestAdmin(runtime, context);
  const projectKey = projectFromContext(context, payload);
  const result = await writeDigest({ deps: runtime, projectKeys: projectKey ? [projectKey] : undefined, adminAccountId: context.accountId });
  return { written: Boolean(result.ok), error: result.error || null, page: result.page || null };
}

export async function onConnectionChange(event, context) {
  // License is checked before any KVS read or write. The graph:connector
  // manifest schema has no filter.appIsLicensed, so this check is the enforcement.
  if (!isLicensed(licenseContext(event, context))) {
    console.warn('onConnectionChange: skipped because the app license is inactive');
    return;
  }
  const change = readConnectionEvent(event);
  const runtime = await createRuntime();
  if (change.action === 'DELETED') {
    await runtime.store.saveConnection(null);
    return { ok: true };
  }
  if (!change.connectionId) return { ok: true };
  await runtime.store.saveConnection({
    connectionId: change.connectionId,
    name: change.name,
    at: new Date().toISOString(),
  });
  try {
    const status = await runtime.store.getStatus();
    if (status?.digest?.url) {
      const connected = await createRuntime();
      const config = await connected.store.getConfig();
      const ingested = await connected.graph.ingest({
        id: `sprint-sentinel-${String(status.digest.title || 'digest').slice(-10)}`,
        title: status.digest.title || 'Sprint Sentinel digest',
        text: status.digest.title || 'Sprint Sentinel is connected.',
        url: status.digest.url,
        now: new Date().toISOString(),
        readerAccountId: typeof config.graphDigestAdmin === 'string' ? config.graphDigestAdmin : null,
      });
      if (ingested?.adminVerificationFailed) {
        const current = await connected.store.getStatus();
        await connected.store.mergeStatus({
          digest: { ...current.digest, readerAccountId: null, lastError: ingested.error, graphIngest: ingested },
        });
      }
    }
  } catch (error) {
    console.error('Teamwork Graph ingest failed', error);
  }
  return { ok: true };
}
