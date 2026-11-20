import { assertIssueKey, assertProjectKey } from '../domain/guards';
import type { ShipGateClient } from '../graph/teamworkGraph';
import { buildRawBundle, releaseIssueSummaries } from './wire';

/** Offline client. It returns wire-format payloads, not pre-scored verdicts. */
export function createFixtureClient(): ShipGateClient {
  return {
    async loadIssueBundle(issueKey) {
      return buildRawBundle(assertIssueKey(issueKey));
    },
    async searchReleaseIssues(projectKey) {
      return releaseIssueSummaries(assertProjectKey(projectKey));
    },
  };
}
