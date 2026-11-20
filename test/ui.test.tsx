// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { getAssessment, getBoard } from '../src/app/service';
import { AS_OF } from '../src/fixtures/world';
import { createFixtureClient } from '../src/fixtures/client';
import { CommandBoard } from '../static/ui/src/components/CommandBoard';
import { IssuePanel } from '../static/ui/src/components/IssuePanel';

const client = createFixtureClient();
const options = { nowIso: AS_OF, cloudId: 'fixture-cloud' };

afterEach(() => cleanup());

describe('custom UI', () => {
  it('shows the token rotation no-go, the score, and a downstream service', async () => {
    const assessment = await getAssessment(client, 'PAY-214', options);
    render(<IssuePanel assessment={assessment} depth={1} onDepth={() => undefined} />);
    expect(screen.getByTestId('issue-key').textContent).toBe('PAY-214');
    expect(screen.getAllByText('NO-GO').length).toBeGreaterThan(0);
    expect(screen.getByTestId('score').textContent).toBe('33');
    expect(screen.getByTestId('service-checkout-api')).toBeTruthy();
    expect(screen.getByTestId('finding-RUNBOOK_STALE')).toBeTruthy();
  });

  it('keeps the second hop off the roster until the hop control asks for it', async () => {
    const assessment = await getAssessment(client, 'PAY-214', options);
    const view = render(<IssuePanel assessment={assessment} depth={1} onDepth={() => undefined} />);
    expect(screen.queryByTestId('service-partner-sandbox')).toBeNull();
    view.rerender(<IssuePanel assessment={assessment} depth={2} onDepth={() => undefined} />);
    expect(screen.getByTestId('service-partner-sandbox')).toBeTruthy();
    expect(screen.getByTestId('score').textContent).toBe('33');
  });

  it('lets a judge move from the no-go card to the hotfix go', async () => {
    const { board, assessments } = await getBoard(client, 'PAY', options);
    const selected = { current: board.featuredIssueKey };
    const view = render(
      <CommandBoard
        board={board}
        assessments={assessments}
        selectedKey={selected.current}
        onSelect={(key) => {
          selected.current = key;
          view.rerender(
            <CommandBoard
              board={board}
              assessments={assessments}
              selectedKey={key}
              onSelect={() => undefined}
              depth={1}
              onDepth={() => undefined}
            />,
          );
        }}
        depth={1}
        onDepth={() => undefined}
      />,
    );
    expect(screen.getByTestId('board-score').textContent).toContain('33');
    fireEvent.click(screen.getByRole('button', { name: /PAY-310/ }));
    expect(screen.getByTestId('board-score').textContent).toContain('100');
    expect(screen.getAllByText('GO').length).toBeGreaterThan(0);
  });

  it('keeps the Forge entry free of fixture issue keys', () => {
    const source = readFileSync('static/ui/src/main.tsx', 'utf8');
    expect(source).not.toContain('PAY-214');
    expect(source).not.toContain('fixtures/world');
  });
});
