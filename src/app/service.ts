import type { ActionResult, Assessment, ProjectBoard } from '../domain/types';
import { ShipGateError } from '../domain/types';
import { assessGraph } from '../engine/assess';
import { traceBlastRadius } from '../engine/blast';
import { buildBoard } from '../engine/summary';
import { AS_OF } from '../fixtures/world';
import { createFixtureClient } from '../fixtures/client';
import { createForgeShipGateClient, normalizeBundle, type ShipGateClient } from '../graph/teamworkGraph';
import { DEFAULT_BLAST_DEPTH } from '../engine/rules';

export interface ServiceOptions {
  nowIso: string;
  cloudId?: string;
  runbookPageId?: string;
  maxDepth?: number;
}

export async function getAssessment(
  client: ShipGateClient,
  issueKey: string,
  options: ServiceOptions,
): Promise<Assessment> {
  const raw = await client.loadIssueBundle(issueKey, {
    cloudId: options.cloudId,
    runbookPageId: options.runbookPageId,
  });
  const graph = normalizeBundle(raw);
  return assessGraph(graph, { nowIso: options.nowIso, maxDepth: options.maxDepth });
}

export async function getBoard(
  client: ShipGateClient,
  projectKey: string,
  options: ServiceOptions,
): Promise<{ board: ProjectBoard; assessments: Assessment[] }> {
  const summaries = await client.searchReleaseIssues(projectKey);
  const assessments: Assessment[] = [];
  const warnings: string[] = [];
  for (const summary of summaries.slice(0, 12)) {
    try {
      assessments.push(await getAssessment(client, summary.key, options));
    } catch (error) {
      warnings.push(`${summary.key}: ${error instanceof Error ? error.message : 'failed'}`);
    }
  }
  const board = buildBoard(
    projectKey,
    assessments[0]?.projectName ?? projectKey,
    assessments,
    warnings,
  );
  return { board, assessments };
}

export async function runNamedAction(
  client: ShipGateClient,
  action: string,
  issueKey: string,
  options: ServiceOptions,
): Promise<ActionResult> {
  try {
    const assessment = await getAssessment(client, issueKey, options);
    if (action === 'trace-blast-radius') {
      const blast = traceBlastRadius(assessment.graph, { maxDepth: options.maxDepth ?? DEFAULT_BLAST_DEPTH });
      const names = blast.nodes.filter((node) => node.depth > 0).map((node) => node.name);
      return {
        ok: true,
        action,
        issueKey,
        dataSource: assessment.dataSource,
        summary: `Blast radius for ${issueKey} at ${blast.maxDepth} hop(s): ${names.join(', ') || 'no downstream services'}. Total impact ${blast.totalImpact}.`,
        blast,
      };
    }
    if (action === 'draft-rollback-checklist') {
      return {
        ok: true,
        action,
        issueKey,
        dataSource: assessment.dataSource,
        summary: assessment.checklist.readyToExecute
          ? `${assessment.checklist.title} is ready to rehearse.`
          : `${assessment.checklist.title} is drafted and blocked by open no-go rules.`,
        checklist: assessment.checklist,
      };
    }
    if (action === 'check-runbook-drift') {
      const items = assessment.drift.items.map((item) => item.title).join('; ');
      return {
        ok: true,
        action,
        issueKey,
        dataSource: assessment.dataSource,
        summary: items
          ? `Runbook drift on ${issueKey}: ${items}.`
          : `No runbook drift on ${issueKey}.`,
        drift: assessment.drift,
      };
    }
    return {
      ok: true,
      action: 'evaluate-release-readiness',
      issueKey,
      dataSource: assessment.dataSource,
      summary: assessment.narrative,
      assessment,
    };
  } catch (error) {
    const coded = error instanceof ShipGateError ? error : null;
    return {
      ok: false,
      action,
      issueKey,
      dataSource: client === undefined ? null : null,
      summary: coded?.message ?? 'ShipGate could not evaluate this issue.',
      error: {
        code: coded?.code ?? 'EVALUATION_FAILED',
        message: coded?.message ?? (error instanceof Error ? error.message : 'Unknown error'),
      },
    };
  }
}

export interface ResolvedCall {
  client: ShipGateClient;
  options: ServiceOptions;
  fixture: boolean;
}

export async function resolveClient(input: {
  fixture: boolean;
  nowIso?: string;
  cloudId?: string;
  runbookPageId?: string;
  maxDepth?: number;
}): Promise<ResolvedCall> {
  if (input.fixture || process.env.SHIPGATE_FIXTURES === '1') {
    return {
      fixture: true,
      client: createFixtureClient(),
      options: {
        nowIso: input.nowIso ?? AS_OF,
        cloudId: input.cloudId ?? 'fixture-cloud',
        runbookPageId: input.runbookPageId,
        maxDepth: input.maxDepth,
      },
    };
  }
  try {
    const client = await createForgeShipGateClient();
    return {
      fixture: false,
      client,
      options: {
        nowIso: new Date().toISOString(),
        cloudId: input.cloudId,
        runbookPageId: input.runbookPageId,
        maxDepth: input.maxDepth,
      },
    };
  } catch (error) {
    throw new ShipGateError(
      'LIVE_UNAVAILABLE',
      `Live Atlassian calls are unavailable (${error instanceof Error ? error.message : 'forge runtime missing'}). Use the local workbench or pass fixture mode explicitly. ShipGate will not substitute demo data for a live failure.`,
    );
  }
}
