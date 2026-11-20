import type { Verdict } from '../../../../src/domain/types';
import { stampText, verdictClass } from './format';

export function VerdictStamp({ verdict, size = 'lg' }: { verdict: Verdict; size?: 'lg' | 'md' | 'sm' }) {
  const tone = verdictClass(verdict);
  const text = stampText(verdict);
  return (
    <span className={`stamp ${tone} ${size} ${text === 'CONDITIONAL' ? 'conditional' : ''}`} role="status">
      {text}
    </span>
  );
}
