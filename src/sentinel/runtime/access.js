// Node 22 cannot bind the named export of the CommonJS @forge/api; read route off the default export.
import api, { default as forgeApi } from '@forge/api';
const { route } = forgeApi;

/**
 * Server-side authorization for user-facing resolvers and Rovo/MCP actions.
 * Every check runs as the calling user (api.asUser), so Jira answers for that
 * user's own permissions. Any error, missing account, or unexpected shape denies.
 *
 * Background work (scheduled scan, scheduled digest, issue events, connection
 * events) has no calling user and keeps the app principal. It only touches
 * projects an admin chose to watch.
 */

async function myPermissions(projectKey, names) {
  const response = projectKey
    ? await api.asUser().requestJira(
        route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${names}`,
        { headers: { Accept: 'application/json' } },
      )
    : await api.asUser().requestJira(
        route`/rest/api/3/mypermissions?permissions=${names}`,
        { headers: { Accept: 'application/json' } },
      );
  if (!response.ok) return null;
  const body = await response.json().catch(() => null);
  return body?.permissions || null;
}

const granted = (permissions, name) => permissions?.[name]?.havePermission === true;

/** True only when the calling user can browse the project. */
export async function canBrowseProject(context, projectKey) {
  if (!context?.accountId || !projectKey) return false;
  try {
    return granted(await myPermissions(projectKey, 'BROWSE_PROJECTS'), 'BROWSE_PROJECTS');
  } catch {
    return false;
  }
}

/** True only when the calling user has the global Jira ADMINISTER permission. */
export async function canAdministerApp(context) {
  if (!context?.accountId) return false;
  try {
    return granted(await myPermissions(null, 'ADMINISTER'), 'ADMINISTER');
  } catch {
    return false;
  }
}

/** Per-project administration: true for a Jira admin, or a project admin of projectKey. */
export async function canAdminister(context, projectKey) {
  if (!context?.accountId) return false;
  try {
    if (granted(await myPermissions(null, 'ADMINISTER'), 'ADMINISTER')) return true;
    if (!projectKey) return false;
    return granted(await myPermissions(projectKey, 'ADMINISTER_PROJECTS'), 'ADMINISTER_PROJECTS');
  } catch {
    return false;
  }
}

/** Filter a list of project keys to those the calling user can browse. */
export async function browsableProjects(context, projectKeys) {
  const out = [];
  for (const key of projectKeys || []) {
    if (await canBrowseProject(context, key)) out.push(key);
  }
  return out;
}

export const DENIED_BROWSE = 'You do not have permission to view this project in Sprint Sentinel.';
export const DENIED_APP_ADMIN = 'Only a Jira admin can change app-wide Sprint Sentinel settings or publish the digest.';
export const DENIED_ADMIN = 'Only a Jira admin or a project admin can change Sprint Sentinel settings.';
