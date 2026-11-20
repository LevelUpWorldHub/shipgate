import type { ContextGraph, DriftItem, DriftReport } from '../domain/types';
import { sectionByHeading } from './parseText';
import {
  isRisky,
  POINTS,
  RISKY_SECTIONS,
  SECTION_POINT_CAP,
  SOFT_SECTIONS,
  STALE_RUNBOOK_DAYS,
} from './rules';
import { daysBetween, formatUtc, versionCovers } from './semver';

export function analyzeRunbookDrift(graph: ContextGraph, nowIso: string): DriftReport {
  const items: DriftItem[] = [];
  const runbook = graph.runbook;
  if (!runbook) {
    items.push({
      code: isRisky(graph.anchor.changeClass) ? 'RUNBOOK_MISSING_RISKY' : 'RUNBOOK_MISSING_SOFT',
      points: isRisky(graph.anchor.changeClass) ? POINTS.RUNBOOK_MISSING_RISKY : POINTS.RUNBOOK_MISSING_SOFT,
      title: 'No runbook linked',
      detail: isRisky(graph.anchor.changeClass)
        ? `${graph.anchor.changeClass} changes need a Confluence runbook linked from the issue or found by search.`
        : 'No Confluence runbook is linked. Lower-risk changes can ship with a note, not a block, when the blast radius is small.',
      evidenceIds: [`issue:${graph.anchor.key}`],
    });
    return { runbookPageId: null, items };
  }

  const evidence = [`page:${runbook.pageId}`];
  const age = runbook.updatedAt ? daysBetween(nowIso, runbook.updatedAt) : null;
  if (age === null) {
    items.push({
      code: 'RUNBOOK_STALE',
      points: POINTS.RUNBOOK_STALE,
      title: 'Runbook has no update timestamp',
      detail: 'Confluence did not return version.createdAt, so freshness cannot be proven.',
      evidenceIds: evidence,
    });
  } else if (age > STALE_RUNBOOK_DAYS) {
    items.push({
      code: 'RUNBOOK_STALE',
      points: POINTS.RUNBOOK_STALE,
      title: `Runbook is ${age} days old`,
      detail: `${runbook.title} was last updated ${formatUtc(runbook.updatedAt)} (${age} days before ${formatUtc(nowIso)}). Freshness limit is ${STALE_RUNBOOK_DAYS} days.`,
      evidenceIds: evidence,
    });
  }

  if (!versionCovers(runbook.appliesToVersion, graph.anchor.releaseVersion)) {
    items.push({
      code: 'RUNBOOK_VERSION_MISMATCH',
      points: POINTS.RUNBOOK_VERSION_MISMATCH,
      title: 'Runbook version does not cover this release',
      detail: `Runbook applies to ${runbook.appliesToVersion ?? 'an unspecified version'}; release is ${graph.anchor.releaseVersion ?? 'unversioned'}.`,
      evidenceIds: evidence,
    });
  }

  const required = isRisky(graph.anchor.changeClass) ? RISKY_SECTIONS : SOFT_SECTIONS;
  let sectionPoints = 0;
  const missing: string[] = [];
  for (const heading of required) {
    if (sectionByHeading(runbook.sections, heading)) continue;
    missing.push(heading);
    sectionPoints += POINTS.RUNBOOK_SECTION;
  }
  if (missing.length > 0) {
    items.push({
      code: 'RUNBOOK_SECTION',
      points: Math.min(SECTION_POINT_CAP, sectionPoints),
      title: `Runbook is missing ${missing.join(', ')}`,
      detail: `Required for a ${graph.anchor.changeClass} change: ${required.join(', ')}.`,
      evidenceIds: evidence,
    });
  }

  const directConsumers = directConsumerNames(graph);
  const scope = runbook.scopeText.toLowerCase();
  const uncovered = directConsumers.filter((name) => !scope.includes(name.toLowerCase()));
  if (uncovered.length > 0) {
    items.push({
      code: 'RUNBOOK_SERVICE_GAP',
      points: POINTS.RUNBOOK_SERVICE_GAP,
      title: 'Runbook scope misses downstream services',
      detail: `Direct consumers not named in Scope: ${uncovered.join(', ')}.`,
      evidenceIds: evidence,
    });
  }

  return { runbookPageId: runbook.pageId, items };
}

export function directConsumerNames(graph: ContextGraph): string[] {
  const changed = new Set(graph.changedServiceIds);
  const names = graph.dependencies.filter((edge) => changed.has(edge.to)).map((edge) => edge.from);
  return [...new Set(names)].sort();
}

export function rollbackState(graph: ContextGraph): 'missing' | 'untested' | 'tested' | 'not_required' {
  const runbook = graph.runbook;
  if (!runbook) return 'missing';
  const rollback = sectionByHeading(runbook.sections, 'Rollback');
  if (!rollback || rollback.body.length < 12) return 'missing';
  const evidence = sectionByHeading(runbook.sections, 'Rollback test evidence');
  const blob = `${evidence?.body ?? ''} ${runbook.rollbackTestText}`.toLowerCase();
  if (!evidence || /not recorded|untested|tbd|to do|todo|missing/.test(blob)) return 'untested';
  if (/passed|drill completed|tested on|green/.test(blob)) return 'tested';
  return 'untested';
}
