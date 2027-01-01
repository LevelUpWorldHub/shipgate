import api, { default as forgeApi } from '@forge/api';
import { collectLinkedIssues, transformLinked } from '../lib/linked.js';
import { truncate } from '../lib/text.js';

const { route } = forgeApi;

/** Authorize and hydrate cross-project linked issues for one reader and one request. */
export async function linkedDataForUser(context, projectKey, data) {
  const links = collectLinkedIssues(data, projectKey);
  const visible = new Map();
  if (!context?.accountId || !links.size) {
    return transformLinked(data, projectKey, { mode: 'shared', links });
  }

  const projects = new Map();
  function browse(project) {
    if (!projects.has(project)) {
      projects.set(project, (async () => {
        try {
          const response = await api.asUser().requestJira(
            route`/rest/api/3/mypermissions?projectKey=${project}&permissions=BROWSE_PROJECTS`,
            { headers: { Accept: 'application/json' } },
          );
          if (!response.ok) return false;
          const body = await response.json();
          return body?.permissions?.BROWSE_PROJECTS?.havePermission === true;
        } catch {
          return false;
        }
      })());
    }
    return projects.get(project);
  }

  const candidates = [...links.values()].filter((link) => link.key && link.projectKey && !link.inconsistent);
  const permissions = new Map();
  await Promise.all([...new Set(candidates.map((link) => link.projectKey))].map(async (project) => {
    permissions.set(project, await browse(project));
  }));
  const allowed = candidates.filter((link) => permissions.get(link.projectKey));

  // Read details as the requesting user as well, so issue-level security and moved issues fail closed.
  for (let offset = 0; offset < allowed.length; offset += 100) {
    const batch = allowed.slice(offset, offset + 100);
    try {
      const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueIdsOrKeys: batch.map((link) => link.key),
          fields: ['project', 'summary', 'status'],
          fieldsByKeys: false,
        }),
      });
      if (!response.ok) continue;
      const body = await response.json();
      if (!Array.isArray(body?.issues)) continue;
      for (const link of batch) {
        const issue = body.issues.find((item) => item?.key === link.key);
        if (!issue || issue.fields?.project?.key !== link.projectKey) continue;
        visible.set(link.id, {
          summary: truncate(issue.fields?.summary || '', 80),
          status: issue.fields?.status?.name || '',
          statusCategory: issue.fields?.status?.statusCategory?.key || null,
        });
      }
    } catch {
      // No app fallback: anything the requesting user cannot read stays redacted.
    }
  }
  return transformLinked(data, projectKey, { mode: 'read', visible, links });
}
