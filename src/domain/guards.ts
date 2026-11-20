import { ShipGateError } from './types';

const ISSUE_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const PAGE_ID = /^\d{1,18}$/;

export function assertIssueKey(value: string): string {
  const key = value.trim().toUpperCase();
  if (!ISSUE_KEY.test(key)) {
    throw new ShipGateError('BAD_ISSUE_KEY', `Issue key "${value}" is not a Jira key like PAY-214.`);
  }
  return key;
}

export function assertProjectKey(value: string): string {
  const key = value.trim().toUpperCase();
  if (!PROJECT_KEY.test(key)) {
    throw new ShipGateError('BAD_PROJECT_KEY', `Project key "${value}" is not a Jira project key.`);
  }
  return key;
}

export function assertPageId(value: string): string {
  const id = value.trim();
  if (!PAGE_ID.test(id)) {
    throw new ShipGateError('BAD_PAGE_ID', 'Page id must be numeric.');
  }
  return id;
}

export function projectKeyFromIssue(issueKey: string): string {
  return assertIssueKey(issueKey).split('-')[0];
}

export function issueAri(cloudId: string, numericId: string): string {
  if (!/^[A-Za-z0-9-]{1,80}$/.test(cloudId) || !/^\d{1,18}$/.test(numericId)) {
    throw new ShipGateError('BAD_ARI', 'Cloud id or issue id cannot be used to build a Teamwork Graph ARI.');
  }
  return `ari:cloud:jira:${cloudId}:issue/${numericId}`;
}
