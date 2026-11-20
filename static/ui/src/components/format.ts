import type { Verdict } from '../../../../src/domain/types';

export function verdictClass(verdict: Verdict): 'go' | 'cond' | 'nogo' {
  if (verdict === 'GO') return 'go';
  if (verdict === 'CONDITIONAL') return 'cond';
  return 'nogo';
}

export function stampText(verdict: Verdict): string {
  if (verdict === 'GO') return 'GO';
  if (verdict === 'CONDITIONAL') return 'CONDITIONAL';
  return 'NO-GO';
}

export function sourceLabel(source: 'live' | 'fixture'): string {
  return source === 'fixture' ? 'Demo data' : 'Live site data';
}
