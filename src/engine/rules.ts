/**
 * Visible scoring policy. Every deduction the UI shows is one of these
 * constants. Change a weight here and the readiness tests must move with it.
 */
import type { ChangeClass } from '../domain/types';

export const GO_MIN = 90;
export const CONDITIONAL_MIN = 60;
export const STALE_RUNBOOK_DAYS = 90;
export const DEFAULT_BLAST_DEPTH = 1;
export const MAX_BLAST_DEPTH = 4;
export const SECTION_POINT_CAP = 8;

export const POINTS = {
  ACTIVE_SEV1: 24,
  ACTIVE_SEV2: 12,
  OPEN_BLOCKER: 14,
  RUNBOOK_MISSING_RISKY: 20,
  RUNBOOK_MISSING_SOFT: 8,
  RUNBOOK_STALE: 10,
  RUNBOOK_VERSION_MISMATCH: 8,
  RUNBOOK_SECTION: 4,
  RUNBOOK_SERVICE_GAP: 6,
  ROLLBACK_MISSING_RISKY: 20,
  ROLLBACK_MISSING_SOFT: 8,
  ROLLBACK_UNTESTED: 8,
  ADR_MISSING_RISKY: 8,
  ADR_UNACCEPTED: 5,
  ADR_VERSION_MISMATCH: 5,
  TESTS_ABSENT: 6,
  BLAST_WIDE: 6,
  FAILED_TARGET_DEPLOY: 10,
  INSUFFICIENT_CONTEXT: 12,
} as const;

export const RISKY_CLASSES: readonly ChangeClass[] = ['auth', 'migration', 'payments'];

export function isRisky(changeClass: ChangeClass): boolean {
  return RISKY_CLASSES.includes(changeClass);
}

export const RISKY_SECTIONS = ['Scope', 'Verification', 'Owners', 'Communications'] as const;
export const SOFT_SECTIONS = ['Scope', 'Verification', 'Owners'] as const;

export const TIER_IMPACT = { tier1: 40, tier2: 22, tier3: 10 } as const;
