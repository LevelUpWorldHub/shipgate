import type { BoardIssue, ProjectBoard } from '../domain/types';
import type { Assessment } from '../domain/types';
import { compareSemver } from './semver';

export function toBoardIssue(assessment: Assessment): BoardIssue {
  return {
    issueKey: assessment.issueKey,
    summary: assessment.summary,
    releaseVersion: assessment.releaseVersion,
    changeClass: assessment.changeClass,
    status: assessment.graph.anchor.status,
    verdict: assessment.verdict,
    score: assessment.score,
    hardRuleCount: assessment.hardRules.length,
    topRisk: assessment.hardRules[0]?.title || assessment.deductions[0]?.title || 'No open deductions',
  };
}

export function pickFeaturedIssue(issues: BoardIssue[]): string | null {
  const authNoGo = issues.find((issue) => issue.verdict === 'NO_GO' && issue.changeClass === 'auth');
  if (authNoGo) return authNoGo.issueKey;
  const ranked = [...issues].sort((a, b) => a.score - b.score);
  return ranked[0]?.issueKey ?? null;
}

export function sortTrain(issues: BoardIssue[]): BoardIssue[] {
  return [...issues].sort(
    (a, b) => compareSemver(a.releaseVersion, b.releaseVersion) || a.issueKey.localeCompare(b.issueKey),
  );
}

export function buildBoard(
  projectKey: string,
  projectName: string,
  assessments: Assessment[],
  warnings: string[],
): ProjectBoard {
  const issues = sortTrain(assessments.map(toBoardIssue));
  return {
    projectKey,
    projectName,
    issues,
    featuredIssueKey: pickFeaturedIssue(issues),
    dataSource: assessments[0]?.dataSource ?? 'live',
    warnings,
  };
}
