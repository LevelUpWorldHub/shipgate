import { describe, expect, it } from 'vitest';
import { parseInput } from '../src/app/input';

describe('cloud id resolution', () => {
  it('uses the Forge context over both payload cloud ids', () => {
    expect(parseInput(
      { issueKey: 'PAY-1', cloudId: 'payload-cloud', context: { cloudId: 'nested-payload-cloud' } },
      { cloudId: 'forge-cloud' },
    ).cloudId).toBe('forge-cloud');
    expect(parseInput({ issueKey: 'PAY-1', cloudId: 'payload-cloud' }, { cloudId: 'forge-cloud' }).cloudId).toBe('forge-cloud');
  });

  it('uses the cloud id in the Forge context extension', () => {
    expect(parseInput({ cloudId: 'payload-cloud' }, { extension: { cloudId: 'extension-cloud' } }).cloudId).toBe('extension-cloud');
  });

  it('keeps Rovo actions working when only the action payload context carries a cloud id', () => {
    expect(parseInput(
      { cloudId: 'payload-cloud', context: { cloudId: 'action-cloud' } },
      { accountId: 'user' },
    ).cloudId).toBe('action-cloud');
    expect(parseInput({ cloudId: 'payload-cloud' }).cloudId).toBe('payload-cloud');
    expect(parseInput({}, {}).cloudId).toBeNull();
  });
});
