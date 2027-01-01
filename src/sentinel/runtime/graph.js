import api, { default as forgeApi } from '@forge/api';
const { route } = forgeApi;
import { graph } from '@forge/teamwork-graph';
import { buildDigestDocument } from '../lib/documents.js';
import { enrichSnapshot } from '../lib/graph.js';

const ADMIN_REQUIRED = 'Teamwork Graph ingest skipped: the digest reader could not be verified as a current Jira admin.';

async function readerIsCurrentAdmin(readerAccountId, verifyCurrentUser) {
  try {
    if (verifyCurrentUser) {
      const response = await api.asUser().requestJira(
        route`/rest/api/3/mypermissions?permissions=ADMINISTER`,
        { headers: { Accept: 'application/json' } },
      );
      if (!response.ok) return false;
      const body = await response.json();
      return body?.permissions?.ADMINISTER?.havePermission === true;
    }
    // Background jobs have no calling user. Ask Jira about the remembered account.
    const response = await api.asApp().requestJira(route`/rest/api/3/permissions/check`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: readerAccountId, globalPermissions: ['ADMINISTER'] }),
    });
    if (!response.ok) return false;
    const body = await response.json();
    if (!Array.isArray(body?.globalPermissions) || !body.globalPermissions.includes('ADMINISTER')) return false;

    const userResponse = await api.asApp().requestJira(
      route`/rest/api/3/user?accountId=${readerAccountId}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!userResponse.ok) return false;
    const user = await userResponse.json();
    return user?.accountId === readerAccountId && user?.active === true;
  } catch {
    return false;
  }
}

export function createGraphClient({ connectionId, cloudId } = {}) {
  return {
    async enrich(snapshot, options = {}) {
      return enrichSnapshot(snapshot, async (query, variables) => {
        const response = await api.asUser().requestTeamworkGraph(query, variables);
        return response.json();
      }, { cloudId, overloadCount: options.overloadCount });
    },
    async ingest({ id, title, text, url, now, readerAccountId, currentUserAccountId }) {
      if (!connectionId) {
        return { ok: false, skipped: true, reason: 'Connect Sprint Sentinel in Teamwork Graph before digests are ingested.' };
      }
      if (typeof readerAccountId !== 'string' || !readerAccountId.trim()) {
        return { ok: false, skipped: true, reason: 'A Jira admin must save Sprint Sentinel settings before digests are ingested.' };
      }
      const verifyCurrentUser = typeof currentUserAccountId === 'string' && currentUserAccountId === readerAccountId;
      if (!(await readerIsCurrentAdmin(readerAccountId, verifyCurrentUser))) {
        return { ok: false, skipped: true, adminVerificationFailed: true, reason: ADMIN_REQUIRED, error: ADMIN_REQUIRED };
      }
      const document = buildDigestDocument({ id, title, text, url, now, readerAccountId });
      const response = await graph.setObjects({
        objects: [document],
        connectionId,
        operationType: 'NORMAL',
      });
      if (response && response.success === false) {
        throw new Error(response.error || 'Teamwork Graph rejected the digest');
      }
      const rejected = response?.results?.rejected || [];
      if (rejected.length) {
        const message = rejected.flatMap((item) => item.errors || []).map((error) => error.message).join('; ');
        throw new Error(message || 'Teamwork Graph rejected the digest document');
      }
      return { ok: true };
    },
  };
}
