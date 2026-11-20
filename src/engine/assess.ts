import type {
  Assessment,
  BlastResult,
  ContextGraph,
  Finding,
  Verdict,
} from '../domain/types';
import { traceBlastRadius } from './blast';
import { analyzeRunbookDrift, rollbackState } from './drift';
import { checklistFromAssessment } from './checklist';
import { CONDITIONAL_MIN, DEFAULT_BLAST_DEPTH, GO_MIN, isRisky, POINTS } from './rules';
import { formatUtc, versionCovers, versionTargetsRelease } from './semver';

export interface AssessOptions {
  nowIso: string;
  maxDepth?: number;
}

export function assessGraph(graph: ContextGraph, options: AssessOptions): Assessment {
  const blast = traceBlastRadius(graph, { maxDepth: options.maxDepth ?? DEFAULT_BLAST_DEPTH });
  const drift = analyzeRunbookDrift(graph, options.nowIso);
  const hardRules: Finding[] = [];
  const deductions: Finding[] = [];
  const notes: Finding[] = [];

  const onPath = new Set(blast.nodes.map((node) => node.serviceId));
  for (const incident of graph.incidents) {
    const touches = incident.services.some((service) => onPath.has(service));
    if (!touches) continue;
    if (incident.active && incident.severity === 'sev1') {
      hardRules.push(
        finding('hard', 'ACTIVE_SEV1', POINTS.ACTIVE_SEV1, `Active SEV1 ${incident.key}`, incident.summary, [
          `issue:${incident.key}`,
        ]),
      );
    } else if (incident.active && incident.severity === 'sev2') {
      const severity = isRisky(graph.anchor.changeClass) ? 'hard' : 'deduction';
      const bucket = severity === 'hard' ? hardRules : deductions;
      bucket.push(
        finding(severity, 'ACTIVE_SEV2', POINTS.ACTIVE_SEV2, `Active SEV2 ${incident.key}`, incident.summary, [
          `issue:${incident.key}`,
        ]),
      );
    } else if (!incident.active) {
      notes.push(
        finding(
          'note',
          'HISTORICAL_INCIDENT',
          0,
          `Closed incident ${incident.key}`,
          `${incident.summary} (${incident.severity}, ${incident.status}). It is not an active block.`,
          [`issue:${incident.key}`],
        ),
      );
    }
  }

  for (const blocker of graph.blockers) {
    hardRules.push(
      finding(
        'hard',
        'OPEN_BLOCKER',
        POINTS.OPEN_BLOCKER,
        `Open release blocker ${blocker.key}`,
        `${blocker.summary} is ${blocker.status} (${blocker.priority}, via ${blocker.via}).`,
        [`issue:${blocker.key}`],
      ),
    );
  }

  for (const item of drift.items) {
    const severity =
      item.code === 'RUNBOOK_MISSING_RISKY' && isRisky(graph.anchor.changeClass) ? 'hard' : 'deduction';
    const bucket = severity === 'hard' ? hardRules : deductions;
    bucket.push(finding(severity, item.code, item.points, item.title, item.detail, item.evidenceIds));
  }

  const rollback = rollbackState(graph);
  if (rollback === 'missing' && graph.runbook) {
    const risky = isRisky(graph.anchor.changeClass);
    const severity = risky ? 'hard' : 'deduction';
    const bucket = severity === 'hard' ? hardRules : deductions;
    bucket.push(
      finding(
        severity,
        risky ? 'ROLLBACK_MISSING_RISKY' : 'ROLLBACK_MISSING_SOFT',
        risky ? POINTS.ROLLBACK_MISSING_RISKY : POINTS.ROLLBACK_MISSING_SOFT,
        'Rollback steps are missing',
        'The runbook has no usable Rollback section.',
        graph.runbook ? [`page:${graph.runbook.pageId}`] : [`issue:${graph.anchor.key}`],
      ),
    );
  } else if (rollback === 'untested') {
    deductions.push(
      finding(
        'deduction',
        'ROLLBACK_UNTESTED',
        POINTS.ROLLBACK_UNTESTED,
        'Rollback is written and untested',
        graph.runbook?.rollbackTestText || 'Rollback test evidence is missing or marked untested.',
        graph.runbook ? [`page:${graph.runbook.pageId}`] : [],
      ),
    );
  }

  if (isRisky(graph.anchor.changeClass)) {
    if (!graph.adr) {
      deductions.push(
        finding(
          'deduction',
          'ADR_MISSING_RISKY',
          POINTS.ADR_MISSING_RISKY,
          'No ADR linked',
          `${graph.anchor.changeClass} changes need an accepted architecture decision.`,
          [`issue:${graph.anchor.key}`],
        ),
      );
    } else if (graph.adr.status !== 'accepted') {
      deductions.push(
        finding(
          'deduction',
          'ADR_UNACCEPTED',
          POINTS.ADR_UNACCEPTED,
          `${graph.adr.title} is ${graph.adr.status}`,
          'The decision record is linked, but it is not accepted.',
          [`page:${graph.adr.pageId}`],
        ),
      );
    } else if (
      graph.anchor.releaseVersion &&
      graph.adr.appliesToVersion &&
      !versionCovers(graph.adr.appliesToVersion, graph.anchor.releaseVersion)
    ) {
      deductions.push(
        finding(
          'deduction',
          'ADR_VERSION_MISMATCH',
          POINTS.ADR_VERSION_MISMATCH,
          'ADR does not cover this version',
          `${graph.adr.title} applies to ${graph.adr.appliesToVersion}; release is ${graph.anchor.releaseVersion}.`,
          [`page:${graph.adr.pageId}`],
        ),
      );
    }
  }

  const changedTiers = graph.services.filter((service) => graph.changedServiceIds.includes(service.name));
  const materialChange =
    isRisky(graph.anchor.changeClass) || changedTiers.some((service) => service.criticality !== 'tier3');
  if (graph.anchor.paths.length === 0) {
    notes.push(
      finding(
        'note',
        'TESTS_UNKNOWN',
        0,
        'Changed paths were not listed',
        'Add a "Changed paths" list to the issue so ShipGate can see whether tests and migrations are in the diff.',
        [`issue:${graph.anchor.key}`],
      ),
    );
  } else if (materialChange && !graph.anchor.paths.some((path) => /test/i.test(path))) {
    deductions.push(
      finding(
        'deduction',
        'TESTS_ABSENT',
        POINTS.TESTS_ABSENT,
        'No test path in the change list',
        `Paths: ${graph.anchor.paths.join(', ')}.`,
        [`issue:${graph.anchor.key}`],
      ),
    );
  }

  if (blast.wide) {
    deductions.push(
      finding(
        'deduction',
        'BLAST_WIDE',
        POINTS.BLAST_WIDE,
        `Blast radius touches ${blast.nodes.filter((node) => node.depth > 0).length} downstream services`,
        blast.nodes
          .filter((node) => node.depth > 0)
          .map((node) => `${node.name} (${node.criticality})`)
          .join(', ') || 'Expanded hop depth increased the radius.',
        blast.nodes.map((node) => `service:${node.serviceId}`),
      ),
    );
  }

  const failed = graph.deployments.filter(
    (deploy) =>
      deploy.state.toLowerCase() === 'failed' &&
      versionTargetsRelease(deploy.version, graph.anchor.releaseVersion),
  );
  if (failed.length > 0) {
    deductions.push(
      finding(
        'deduction',
        'FAILED_TARGET_DEPLOY',
        POINTS.FAILED_TARGET_DEPLOY,
        `Target deploy failed: ${failed.map((deploy) => deploy.version).join(', ')}`,
        failed
          .map((deploy) => `${deploy.service ?? 'service'} ${deploy.environment} ${deploy.state}`)
          .join('; '),
        failed.map((deploy) => deploy.id),
      ),
    );
  }

  const prodLag = graph.deployments.find(
    (deploy) =>
      deploy.environment.toLowerCase() === 'production' &&
      deploy.state.toLowerCase() === 'successful' &&
      graph.anchor.releaseVersion &&
      !versionTargetsRelease(deploy.version, graph.anchor.releaseVersion),
  );
  const staged = graph.deployments.find(
    (deploy) =>
      deploy.environment.toLowerCase() !== 'production' &&
      deploy.state.toLowerCase() === 'successful' &&
      versionTargetsRelease(deploy.version, graph.anchor.releaseVersion),
  );
  if (staged && prodLag && hardRules.length === 0) {
    notes.push(
      finding(
        'note',
        'PROD_NOT_PROMOTED',
        0,
        'Staging is ahead of production',
        `${staged.service ?? 'The service'} ${staged.version} is ${staged.state} on ${staged.environment}. Last production success on the graph is ${prodLag.version} (${formatUtc(prodLag.updatedAt)}).`,
        [staged.id],
      ),
    );
  }

  const openPr = graph.pullRequests.filter((pr) => !/merge/i.test(pr.status));
  if (openPr.length > 0) {
    notes.push(
      finding(
        'note',
        'PR_OPEN',
        0,
        `Pull request still ${openPr[0].status.toLowerCase()}`,
        openPr.map((pr) => pr.title).join('; '),
        openPr.map((pr) => pr.id),
      ),
    );
  }

  if (graph.changedServiceIds.length === 0 && !graph.runbook && graph.pullRequests.length === 0) {
    deductions.push(
      finding(
        'deduction',
        'INSUFFICIENT_CONTEXT',
        POINTS.INSUFFICIENT_CONTEXT,
        'Not enough context to stamp GO',
        'ShipGate found the issue and little else: no service, runbook, or pull request. A GO stamp is withheld.',
        [`issue:${graph.anchor.key}`],
      ),
    );
  }

  const pointsDeducted = sumPoints(hardRules) + sumPoints(deductions);
  const score = Math.max(0, 100 - pointsDeducted);
  const contextThin = deductions.some((item) => item.code === 'INSUFFICIENT_CONTEXT');
  let verdict: Verdict;
  if (hardRules.length > 0 || score < CONDITIONAL_MIN) verdict = 'NO_GO';
  else if (contextThin || score < GO_MIN) verdict = 'CONDITIONAL';
  else verdict = 'GO';

  const formula = `100 − ${pointsDeducted} = ${score}`;
  const draft: Assessment = {
    issueKey: graph.anchor.key,
    summary: graph.anchor.summary,
    projectKey: graph.anchor.projectKey,
    projectName: graph.anchor.projectName,
    releaseVersion: graph.anchor.releaseVersion,
    changeClass: graph.anchor.changeClass,
    verdict,
    score,
    pointsDeducted,
    formula,
    thresholds: { goMin: GO_MIN, conditionalMin: CONDITIONAL_MIN },
    hardRules,
    deductions,
    notes,
    blast,
    drift,
    checklist: { title: '', readyToExecute: false, steps: [], markdown: '' },
    graph,
    narrative: '',
    dataSource: graph.dataSource,
    warnings: graph.warnings,
  };
  draft.checklist = checklistFromAssessment(draft);
  draft.narrative = narrate(draft);
  return draft;
}

function narrate(assessment: Assessment): string {
  const downstream = assessment.blast.nodes.filter((node) => node.depth > 0).map((node) => node.name);
  const rules = assessment.hardRules.map((rule) => rule.title).join('; ');
  const top = [...assessment.hardRules, ...assessment.deductions]
    .slice(0, 3)
    .map((item) => item.title)
    .join('; ');
  return [
    `ShipGate evaluated ${assessment.issueKey} (${assessment.summary}) at ${assessment.score}/100.`,
    `Verdict: ${assessment.verdict}.`,
    rules ? `Hard rules: ${rules}.` : 'No hard no-go rule fired.',
    top ? `Largest items: ${top}.` : 'No deductions.',
    downstream.length ? `Downstream: ${downstream.join(', ')}.` : 'No downstream services at this hop depth.',
    `Score ${assessment.formula}. GO requires ${assessment.thresholds.goMin}+ with no hard rules.`,
  ].join(' ');
}

function sumPoints(items: Finding[]): number {
  return items.reduce((sum, item) => sum + item.points, 0);
}

function finding(
  severity: Finding['severity'],
  code: string,
  points: number,
  title: string,
  detail: string,
  evidenceIds: string[],
): Finding {
  return {
    id: `${severity}:${code}:${title}`,
    code,
    severity,
    points,
    title,
    detail,
    evidenceIds,
  };
}

export function topRisk(assessment: Assessment): string {
  return assessment.hardRules[0]?.title || assessment.deductions[0]?.title || 'No open deductions';
}

export function reblast(assessment: Assessment, maxDepth: number): BlastResult {
  return traceBlastRadius(assessment.graph, { maxDepth });
}
