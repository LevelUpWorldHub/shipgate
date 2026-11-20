import type { Assessment, Checklist, ChecklistStep, ContextGraph } from '../domain/types';
import { formatUtc } from './semver';

export function draftRollbackChecklist(graph: ContextGraph, hardRuleTitles: string[]): Checklist {
  const changed = graph.services.filter((service) => graph.changedServiceIds.includes(service.name));
  const consumers = graph.dependencies
    .filter((edge) => graph.changedServiceIds.includes(edge.to))
    .map((edge) => edge.from);
  const uniqueConsumers = [...new Set(consumers)];
  const steps: ChecklistStep[] = [];
  const blocked = hardRuleTitles.length > 0;

  const push = (phase: string, text: string, owner: string | null, blocking: boolean) => {
    steps.push({ order: steps.length + 1, phase, text, owner, blocking });
  };

  push(
    'Hold',
    blocked
      ? `Do not execute this rollback until the no-go rules clear: ${hardRuleTitles.join('; ')}.`
      : 'Freeze the release pipeline and announce a hold in the deploy channel before touching production.',
    graph.anchor.assignee,
    blocked,
  );

  for (const service of changed) {
    const lastGood = graph.deployments.find(
      (deploy) =>
        deploy.service === service.name &&
        deploy.environment.toLowerCase() === 'production' &&
        deploy.state.toLowerCase() === 'successful',
    );
    push(
      'Revert',
      lastGood
        ? `Roll ${service.name} back to production ${lastGood.version ?? 'the last successful build'} from ${formatUtc(lastGood.updatedAt)}.`
        : `Roll ${service.name} back to the last known-good production build. ShipGate did not find a successful production deployment in the graph.`,
      service.owner,
      false,
    );
  }

  if (graph.anchor.changeClass === 'migration') {
    const restore = graph.runbook?.rollbackText || 'No restore steps were found in the runbook.';
    push('Data', `Database rollback: ${restore}`, changed[0]?.owner ?? null, true);
  } else if (graph.runbook?.rollbackText) {
    push('Change', graph.runbook.rollbackText, changed[0]?.owner ?? null, false);
  } else {
    push(
      'Change',
      'No rollback steps are written. Write the flag, config, or deploy revert before shipping.',
      graph.anchor.assignee,
      true,
    );
  }

  for (const name of uniqueConsumers) {
    const service = graph.services.find((item) => item.name === name);
    push(
      'Watch',
      `Watch ${name} (${service?.criticality ?? 'unknown tier'}) for auth, timeout, and data errors after the revert.`,
      service?.owner ?? null,
      false,
    );
  }

  push(
    'Prove',
    graph.runbook?.sections.find((section) => section.heading.toLowerCase() === 'verification')?.body ||
      'Run the verification checks named in the runbook, then confirm error rate and the primary user path.',
    graph.anchor.assignee,
    false,
  );

  const title = `Rollback checklist for ${graph.anchor.key}`;
  const markdown = [
    `# ${title}`,
    '',
    blocked ? `> Blocked. ${hardRuleTitles.join(' ')}` : '> Safe to rehearse. No hard no-go rule is open.',
    '',
    ...steps.map((step) => `${step.order}. **${step.phase}.** ${step.text}${step.owner ? ` _Owner: ${step.owner}._` : ''}`),
    '',
  ].join('\n');

  return {
    title,
    readyToExecute: !blocked,
    steps,
    markdown,
  };
}

export function checklistFromAssessment(assessment: Pick<Assessment, 'graph' | 'hardRules'>): Checklist {
  return draftRollbackChecklist(
    assessment.graph,
    assessment.hardRules.map((rule) => rule.title),
  );
}
