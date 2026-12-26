import { describe, expect, it } from 'vitest';
import { runCli } from '../src/cli';
import { getAssessment, getBoard } from '../src/app/service';
import { parseInput } from '../src/app/input';
import {
  checkRunbookDrift,
  draftRollbackChecklist,
  evaluateReleaseReadiness,
  traceBlastRadius,
} from '../src/actions';
import { AS_OF } from '../src/fixtures/world';
import { createFixtureClient } from '../src/fixtures/client';
import { traceBlastRadius as trace } from '../src/engine/blast';
import { assessGraph } from '../src/engine/assess';
import type { ContextGraph } from '../src/domain/types';
import { ShipGateError } from '../src/domain/types';
import { daysBetween, versionCovers } from '../src/engine/semver';
import { normalizeBundle } from '../src/graph/teamworkGraph';
import { buildRawBundle } from '../src/fixtures/wire';

const client = createFixtureClient();
const options = { nowIso: AS_OF, cloudId: 'fixture-cloud' };

async function score(key: string, maxDepth?: number) {
  return getAssessment(client, key, { ...options, maxDepth });
}

describe('payments train', () => {
  it('stamps the token rotation NO-GO at 33 with three downstream services', async () => {
    const result = await score('PAY-214');
    expect(result.verdict).toBe('NO_GO');
    expect(result.score).toBe(33);
    expect(result.formula).toBe('100 − 67 = 33');
    expect(result.hardRules.map((item) => item.code)).toEqual(['OPEN_BLOCKER']);
    expect(result.deductions.map((item) => item.code)).toEqual([
      'RUNBOOK_STALE',
      'RUNBOOK_VERSION_MISMATCH',
      'RUNBOOK_SECTION',
      'RUNBOOK_SERVICE_GAP',
      'ROLLBACK_UNTESTED',
      'ADR_UNACCEPTED',
      'TESTS_ABSENT',
      'BLAST_WIDE',
    ]);
    expect(result.blast.nodes.filter((node) => node.depth > 0).map((node) => node.serviceId).sort()).toEqual([
      'checkout-api',
      'mobile-session',
      'partner-gateway',
    ]);
    expect(result.hardRules.some((item) => item.code === 'ACTIVE_SEV1')).toBe(false);
    expect(result.notes.some((item) => item.code === 'HISTORICAL_INCIDENT')).toBe(true);
    expect(result.narrative).toContain('NO_GO');
    expect(result.checklist.readyToExecute).toBe(false);
    expect(result.checklist.markdown).toContain('checkout-api');
    expect(result.checklist.markdown).toContain('PAY-215');
  });

  it('stamps the payments hotfix GO', async () => {
    const result = await score('PAY-310');
    expect(result.verdict).toBe('GO');
    expect(result.score).toBe(100);
    expect(result.hardRules).toEqual([]);
    expect(result.deductions).toEqual([]);
    expect(result.notes.map((item) => item.code)).toContain('PROD_NOT_PROMOTED');
    expect(result.checklist.readyToExecute).toBe(true);
    expect(result.drift.items).toEqual([]);
  });

  it('blocks the ledger migration on the active SEV1 and a failed target deploy', async () => {
    const result = await score('PAY-118');
    expect(result.verdict).toBe('NO_GO');
    expect(result.score).toBe(9);
    expect(result.hardRules.map((item) => item.code)).toEqual(['ACTIVE_SEV1', 'OPEN_BLOCKER']);
    expect(result.deductions.map((item) => item.code)).toContain('FAILED_TARGET_DEPLOY');
    expect(result.blast.nodes.filter((node) => node.depth > 0).map((node) => node.serviceId).sort()).toEqual([
      'checkout-api',
      'risk-engine',
      'settlements',
    ]);
    expect(result.notes.map((item) => item.code)).toContain('PR_OPEN');
    expect(result.checklist.markdown).toContain('snapshot');
  });

  it('stamps the retry-policy change CONDITIONAL', async () => {
    const result = await score('PAY-256');
    expect(result.verdict).toBe('CONDITIONAL');
    expect(result.score).toBe(86);
    expect(result.hardRules).toEqual([]);
    expect(result.deductions.map((item) => item.code)).toEqual(['ROLLBACK_UNTESTED', 'TESTS_ABSENT']);
  });

  it('expands a second hop from the token service to partner-sandbox only when asked', async () => {
    const deeper = await score('PAY-214', 2);
    expect(deeper.blast.nodes.map((node) => node.serviceId)).toContain('partner-sandbox');
    expect(deeper.blast.nodes.find((node) => node.serviceId === 'partner-sandbox')?.depth).toBe(2);
  });

  it('builds one release train and features the auth no-go', async () => {
    const { board } = await getBoard(client, 'PAY', options);
    expect(board.issues.map((issue) => issue.issueKey)).toEqual(['PAY-214', 'PAY-310', 'PAY-256', 'PAY-118']);
    expect(board.featuredIssueKey).toBe('PAY-214');
    expect(board.issues.map((issue) => issue.verdict)).toEqual(['NO_GO', 'GO', 'CONDITIONAL', 'NO_GO']);
    expect(board.dataSource).toBe('fixture');
  });

  it('is deterministic across two reads', async () => {
    const left = await score('PAY-214');
    const right = await score('PAY-214');
    expect(left.score).toBe(right.score);
    expect(left.narrative).toBe(right.narrative);
    expect(left.checklist.markdown).toBe(right.checklist.markdown);
  });
});

describe('graph wiring', () => {
  it('normalizes fixture wire payloads instead of a side channel', async () => {
    const raw = buildRawBundle('PAY-214');
    expect(raw.issue).not.toBeNull();
    expect(JSON.stringify(raw.teamworkGraph)).toContain('jiraWorkItemLinkedExternalPullRequests'.replace('jiraWorkItemLinkedExternalPullRequests', 'pullRequests'));
    const graph = normalizeBundle(raw);
    expect(graph.dataSource).toBe('fixture');
    expect(graph.runbook?.appliesToVersion).toBe('1.9.0');
    expect(graph.runbook?.pageId).toBe('4421');
    expect(graph.adr?.status).toBe('proposed');
    expect(graph.pullRequests[0]?.status).toBe('MERGED');
    expect(graph.changedServiceIds).toEqual(['token-service']);
    expect(graph.anchor.paths).toEqual(['src/auth/TokenSigner.java', 'src/auth/TokenKeyRing.java']);
    expect(graph.provenance.map((item) => item.source)).toContain('Teamwork Graph pull requests');
  });

  it('does not let a missing catalog invent downstream services', () => {
    const raw = buildRawBundle('PAY-214');
    raw.pages = raw.pages.filter((page) => !page.labels.includes('service-catalog'));
    const graph = normalizeBundle(raw);
    expect(graph.warnings.some((warning) => warning.startsWith('SERVICE_CATALOG_MISSING'))).toBe(true);
    expect(graph.dependencies).toEqual([]);
    const assessment = assessGraph(graph, { nowIso: AS_OF });
    expect(assessment.blast.nodes.map((node) => node.serviceId)).toEqual(['token-service']);
  });

  it('rejects an unknown issue without inventing a verdict', async () => {
    await expect(score('PAY-999')).rejects.toBeInstanceOf(ShipGateError);
  });

  it('stops on a dependency cycle', () => {
    const graph = cycleGraph();
    const blast = trace(graph, { maxDepth: 4 });
    expect(blast.nodes.map((node) => node.serviceId).sort()).toEqual(['alpha', 'beta']);
  });
});

describe('policy edges', () => {
  it('covers a release only when the document version is at least that semver', () => {
    expect(versionCovers('2.4.1', '2.4.1')).toBe(true);
    expect(versionCovers('2.4.0', '2.4.1')).toBe(false);
    expect(versionCovers('1.9.0', '2.4.0')).toBe(false);
    expect(versionCovers('3.0.0', '2.4.1')).toBe(true);
    expect(daysBetween(AS_OF, '2026-04-20T18:00:00.000Z')).toBe(214);
  });

  it('withholds GO when context is thin even if nothing else is wrong', () => {
    const graph = cycleGraph();
    graph.changedServiceIds = [];
    graph.services = [];
    graph.runbook = null;
    graph.anchor.changeClass = 'other';
    graph.anchor.paths = [];
    const assessment = assessGraph(graph, { nowIso: AS_OF });
    expect(assessment.verdict).not.toBe('GO');
    expect(assessment.deductions.some((item) => item.code === 'INSUFFICIENT_CONTEXT')).toBe(true);
  });

  it('forces NO_GO on an active SEV1 even when the numeric score would otherwise pass', () => {
    const graph = cycleGraph();
    graph.anchor.changeClass = 'other';
    graph.anchor.paths = ['src/test/OkTest.java'];
    graph.incidents = [
      {
        key: 'INC-1',
        summary: 'Down',
        severity: 'sev1',
        active: true,
        status: 'In Progress',
        services: ['alpha'],
        url: null,
        updatedAt: AS_OF,
      },
    ];
    const assessment = assessGraph(graph, { nowIso: AS_OF });
    expect(assessment.hardRules.map((item) => item.code)).toContain('ACTIVE_SEV1');
    expect(assessment.verdict).toBe('NO_GO');
  });
});

const LICENSED = { license: { active: true, type: 'COMMERCIAL' } };

describe('actions and input', () => {
  it('falls back to the Jira context issue key', async () => {
    const result = await evaluateReleaseReadiness(
      { fixture: true },
      { jira: { url: 'https://pay.example.atlassian.net/browse/PAY-310' }, license: { active: true, type: 'COMMERCIAL' } },
    );
    expect(result.ok).toBe(true);
    expect(result.assessment?.verdict).toBe('GO');
  });

  it('rejects a numeric issue key instead of guessing', async () => {
    const result = await evaluateReleaseReadiness({ issueKey: 214, fixture: true }, LICENSED);
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('BAD_ISSUE_KEY');
  });

  it('traces, drafts, and checks drift through the same handlers', async () => {
    const blast = await traceBlastRadius({ issueKey: 'PAY-214', fixture: true, maxDepth: 1 }, LICENSED);
    expect(blast.blast?.nodes.filter((node) => node.depth > 0)).toHaveLength(3);
    const checklist = await draftRollbackChecklist({ issueKey: 'PAY-214', fixture: true }, LICENSED);
    expect(checklist.checklist?.markdown).toContain('token-service');
    const drift = await checkRunbookDrift({ issueKey: 'PAY-214', fixture: true }, LICENSED);
    expect(drift.drift?.items.map((item) => item.code)).toContain('RUNBOOK_STALE');
  });

  it('exits 3, 0, and 2 for no-go, go, and conditional', async () => {
    const writes: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      expect(await runCli(['--issue', 'PAY-214'])).toBe(3);
      expect(await runCli(['--issue', 'PAY-310'])).toBe(0);
      expect(await runCli(['--issue', 'PAY-256'])).toBe(2);
      expect(await runCli(['--issue', 'PAY-118'])).toBe(3);
    } finally {
      process.stdout.write = original;
    }
    expect(writes.join('')).toContain('NO_GO 33 PAY-214');
  });

  it('reads the issue key from a browse URL in the action payload context', () => {
    const parsed = parseInput({
      fixture: true,
      context: { jira: { url: 'https://example.atlassian.net/browse/PAY-118' } },
    });
    expect(parsed.issueKey).toBe('PAY-118');
    expect(parsed.fixture).toBe(true);
  });
});

function cycleGraph(): ContextGraph {
  return {
    anchor: {
      key: 'PAY-1',
      numericId: '1',
      summary: 'Synthetic',
      status: 'In Progress',
      statusCategory: 'indeterminate',
      issueType: 'Story',
      priority: 'Medium',
      releaseVersion: '1.0.0',
      changeClass: 'other',
      assignee: null,
      projectKey: 'PAY',
      projectName: 'Payments Platform',
      paths: [],
      labels: [],
      url: null,
    },
    services: [
      { id: 'service:alpha', name: 'alpha', criticality: 'tier3', owner: null },
      { id: 'service:beta', name: 'beta', criticality: 'tier3', owner: null },
    ],
    dependencies: [
      { from: 'beta', to: 'alpha', relation: 'depends_on' },
      { from: 'alpha', to: 'beta', relation: 'depends_on' },
    ],
    changedServiceIds: ['alpha'],
    runbook: {
      pageId: '1',
      title: 'Runbook',
      url: null,
      appliesToVersion: '1.0.0',
      updatedAt: AS_OF,
      sections: [
        { heading: 'Scope', body: 'alpha beta' },
        { heading: 'Rollback', body: 'Revert the config flag immediately.' },
        { heading: 'Rollback test evidence', body: 'Drill completed on staging, passed.' },
        { heading: 'Verification', body: 'Check the canary.' },
        { heading: 'Owners', body: 'alpha: Ada' },
      ],
      scopeText: 'alpha beta',
      rollbackText: 'Revert the config flag immediately.',
      rollbackTestText: 'Drill completed on staging, passed.',
      plainText: '',
    },
    adr: null,
    pullRequests: [],
    deployments: [],
    incidents: [],
    blockers: [],
    people: [],
    nodes: [],
    edges: [],
    warnings: [],
    provenance: [],
    dataSource: 'fixture',
  };
}
