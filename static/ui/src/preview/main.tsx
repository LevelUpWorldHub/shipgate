import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getBoard } from '../../../../src/app/service';
import type { Assessment, ProjectBoard } from '../../../../src/domain/types';
import { createFixtureClient } from '../../../../src/fixtures/client';
import { AS_OF } from '../../../../src/fixtures/world';
import { Workbench } from './Workbench';
import '../styles.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/fraunces/600.css';

function PreviewApp() {
  const [board, setBoard] = useState<ProjectBoard | null>(null);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getBoard(createFixtureClient(), 'PAY', { nowIso: AS_OF, cloudId: 'fixture-cloud' })
      .then((loaded) => {
        setBoard(loaded.board);
        setAssessments(loaded.assessments);
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'The demo train failed to load.');
      });
  }, []);

  if (error) return <p className="error-box">{error}</p>;
  if (!board) {
    return (
      <main className="frame" aria-busy="true">
        <p className="eyebrow">Loading the PAY release train</p>
        <div className="skeleton" />
        <div className="skeleton" />
        <div className="skeleton" />
      </main>
    );
  }
  return <Workbench board={board} assessments={assessments} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PreviewApp />
  </StrictMode>,
);
