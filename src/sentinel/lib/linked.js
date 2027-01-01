import { normalizeIssueKey, normalizeProjectKey, projectKeyFromIssueKey } from './ids.js';
import { fixSummary, fallbackExplanation } from './fallback.js';
import { truncate } from './text.js';

export const RESTRICTED_LINKED_ISSUE = 'restricted linked issue';

const BLOCKER_FIELDS = new Set(['blockers', 'blockedBy', 'linkedBlockers']);

function validKey(key) {
  return typeof key === 'string' && normalizeIssueKey(key) === key;
}

export function isCrossProjectLink(blocker, projectKey) {
  const key = blocker && typeof blocker === 'object' ? (blocker.key ?? blocker.issueKey) : blocker;
  if (blocker && typeof blocker === 'object' && blocker.restricted === true) return false;
  if (blocker && typeof blocker === 'object' && blocker.crossProject === true) return true;
  return !validKey(key) || projectKeyFromIssueKey(key) !== normalizeProjectKey(projectKey);
}

function blockerKey(blocker) {
  return blocker && typeof blocker === 'object' ? (blocker.key ?? blocker.issueKey) : blocker;
}

function idOf(key) {
  return typeof key === 'string' ? key : JSON.stringify(key ?? null);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

/** Collect cross-project linked issues, including legacy proposals that only kept text. */
export function collectLinkedIssues(data, projectKey) {
  const links = new Map();
  const add = (blocker) => {
    if (blocker == null) return;
    if (typeof blocker === 'object' && blocker.restricted === true) return;
    if (!isCrossProjectLink(blocker, projectKey)) return;
    const key = blockerKey(blocker);
    const id = idOf(key);
    const entry = links.get(id) || {
      id,
      key: validKey(key) ? key : null,
      projectKey: validKey(key) ? projectKeyFromIssueKey(key) : null,
      summaries: new Set(),
      statuses: new Set(),
      inconsistent: false,
    };
    if (entry.projectKey && entry.projectKey === normalizeProjectKey(projectKey)) entry.inconsistent = true;
    if (blocker && typeof blocker === 'object') {
      if (typeof blocker.summary === 'string' && blocker.summary.trim()) entry.summaries.add(blocker.summary);
      for (const status of [blocker.status, blocker.statusName]) {
        if (typeof status === 'string' && status.trim()) entry.statuses.add(status);
      }
    }
    links.set(id, entry);
  };

  const walk = (value) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!value || typeof value !== 'object') return;

    // Legacy proposals retained the generated title even after filtering write targets.
    if (value.type === 'blocked') {
      for (const field of ['title', 'explanation', 'fixSummary']) {
        const text = value[field];
        if (typeof text !== 'string') continue;
        const title = / is blocked by (.+)$/.exec(text);
        const detail = / cannot finish while (.+?) is still open\./.exec(text);
        for (const match of [title, detail]) {
          if (!match) continue;
          for (const token of match[1].matchAll(/(?:^|[\s,])([A-Z][A-Z0-9_]{1,19}-\d+)(?=$|[\s,.(])/g)) add(token[1]);
        }
      }
    }

    if (typeof value.action === 'string' && typeof value.detail === 'string') {
      const title = / is blocked by (.+)$/.exec(value.detail);
      if (title) {
        for (const token of title[1].matchAll(/(?:^|[\s,])([A-Z][A-Z0-9_]{1,19}-\d+)(?=$|[\s,.(])/g)) add(token[1]);
      }
    }

    // A stored legacy proposal may itself name a target in another project.
    for (const field of ['issueKey', 'parentKey']) {
      if (typeof value[field] === 'string' && validKey(value[field])
        && projectKeyFromIssueKey(value[field]) !== normalizeProjectKey(projectKey)) add(value[field]);
    }

    for (const [field, child] of Object.entries(value)) {
      if ((BLOCKER_FIELDS.has(field) || field === 'blockerKeys') && Array.isArray(child)) {
        child.forEach(add);
      }
      if (field === 'inwardIssue' || field === 'outwardIssue') {
        if (child && typeof child === 'object') {
          add({
            key: child.key,
            summary: child.fields?.summary || child.summary || '',
            status: child.fields?.status?.name || '',
          });
        }
      }
      walk(child);
    }
  };
  walk(data);
  return links;
}

/**
 * mode:
 * - storage: keep internal keys so later readers can be authorized, but drop cross-project details.
 * - read/shared: hide every cross-project link that is not explicitly visible.
 */
export function transformLinked(data, projectKey, { mode = 'shared', visible = new Map(), links = collectLinkedIssues(data, projectKey) } = {}) {
  const hidden = [...links.values()].filter((link) => mode !== 'storage' && !(mode === 'read' && visible.has(link.id)));
  const isHidden = (blocker) => {
    if (!isCrossProjectLink(blocker, projectKey)) return false;
    if (mode === 'storage') return false;
    return !(mode === 'read' && visible.has(idOf(blockerKey(blocker))));
  };
  const affected = (blocker) => blocker != null && isCrossProjectLink(blocker, projectKey);

  const patterns = hidden
    .flatMap((link) => {
      const items = [...link.summaries].map((summary) => ({ text: summary, key: false }));
      items.push({ text: link.id, key: true });
      return items;
    })
    .filter((item) => item.text)
    .sort((a, b) => b.text.length - a.text.length);

  // Storage removes summaries and statuses from free text too.
  const storagePatterns = mode === 'storage'
    ? [...links.values()].flatMap((link) => [...link.summaries]).filter(Boolean).sort((a, b) => b.length - a.length)
    : [];

  function scrub(text) {
    let out = text;
    for (const link of hidden) {
      // Remove generated status text together with the hidden issue key.
      out = out.replace(new RegExp('(?<![A-Z0-9_-])' + escapeRegex(link.id) + '\\s*\\([^)]*\\)', 'gi'), RESTRICTED_LINKED_ISSUE);
    }
    for (const pattern of patterns) {
      if (pattern.key) {
        out = out.replace(new RegExp('(?<![A-Z0-9_])' + escapeRegex(pattern.text) + '(?![A-Z0-9_])', 'gi'), RESTRICTED_LINKED_ISSUE);
      } else {
        out = out.replace(new RegExp(escapeRegex(pattern.text), 'gi'), RESTRICTED_LINKED_ISSUE);
      }
    }
    for (const summary of storagePatterns) {
      out = out.replace(new RegExp(escapeRegex(summary), 'gi'), RESTRICTED_LINKED_ISSUE);
    }
    if (mode === 'storage') {
      for (const link of links.values()) {
        out = out.replace(new RegExp('(?<![A-Z0-9_])' + escapeRegex(link.id) + '\\s*\\([^)]*\\)', 'gi'), link.id);
      }
    }
    return out;
  }

  function renderBlocker(blocker, field) {
    if (blocker && typeof blocker === 'object' && blocker.restricted === true) {
      return { restricted: true, label: RESTRICTED_LINKED_ISSUE };
    }
    if (!affected(blocker)) return walk(blocker);
    const key = blockerKey(blocker);
    if (isHidden(blocker)) return { restricted: true, label: RESTRICTED_LINKED_ISSUE };
    if (mode === 'storage') return { key, crossProject: true };
    const live = visible.get(idOf(key));
    if (field === 'blockedBy') {
      return {
        key,
        summary: live.summary,
        statusName: live.status,
        statusCategory: live.statusCategory,
      };
    }
    return { key, status: live.status, summary: live.summary };
  }

  function label(blocker, withStatus = false) {
    if (blocker && typeof blocker === 'object' && blocker.restricted === true) return RESTRICTED_LINKED_ISSUE;
    const key = String(blockerKey(blocker) ?? '');
    if (!affected(blocker)) {
      const status = blocker && typeof blocker === 'object' ? (blocker.status || blocker.statusName || '') : '';
      return withStatus ? key + ' (' + (status || 'open') + ')' : key;
    }
    if (isHidden(blocker)) return RESTRICTED_LINKED_ISSUE;
    if (mode === 'storage') return withStatus ? key + ' (open)' : key;
    const live = visible.get(idOf(key));
    return withStatus ? key + ' (' + (live?.status || 'open') + ')' : key;
  }

  function recordBlockers(value) {
    if (Array.isArray(value.evidence?.blockers)) return value.evidence.blockers;
    if (Array.isArray(value.linkedBlockers)) return value.linkedBlockers;
    if (Array.isArray(value.blockedBy)) return value.blockedBy;
    return null;
  }

  function walk(value) {
    if (typeof value === 'string') return scrub(value);
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== 'object') return value;

    const out = {};
    for (const [field, child] of Object.entries(value)) {
      let outputField = scrub(field);
      if (outputField === '__proto__') continue;
      if (BLOCKER_FIELDS.has(field) && Array.isArray(child)) {
        out[outputField] = child.map((blocker) => renderBlocker(blocker, field));
      } else if (field === 'blockerKeys' && Array.isArray(child)) {
        out[outputField] = child.filter((key) => !isHidden(key)).map(walk);
      } else if (field === 'inwardIssue' || field === 'outwardIssue') {
        if (child && typeof child === 'object' && !isCrossProjectLink(child, projectKey)) {
          out[outputField] = walk(child);
        } else if (child != null) {
          if (mode === 'storage') out[outputField] = { key: child.key, crossProject: true };
          else if (!isHidden(child) && visible.has(idOf(child.key))) {
            const live = visible.get(idOf(child.key));
            out[outputField] = { key: child.key, fields: { summary: live.summary, status: { name: live.status } } };
          } else out[outputField] = { restricted: true, label: RESTRICTED_LINKED_ISSUE };
        }
      } else if (field === 'evidence' && child && typeof child === 'object' && !Array.isArray(child)
        && Array.isArray(child.titles) && child.graphAssignedCount != null) {
        // Teamwork Graph titles carry no project, so their visibility to this reader is unknown.
        const evidence = walk({ ...child, titles: [] });
        if (mode !== 'storage') evidence.titles = child.titles.length ? [RESTRICTED_LINKED_ISSUE] : [];
        else evidence.titles = [];
        out[outputField] = evidence;
      } else {
        out[outputField] = walk(child);
      }
    }
    return out;
  }

  // Replace free text per risk or proposal. A model may have paraphrased a restricted
  // summary or status, so removing only literal matches would not be sufficient.
  function rewriteRecord(value) {
    const own = collectLinkedIssues(value, projectKey);
    const original = recordBlockers(value);
    let blockers = original;
    if (!blockers) {
      const keys = new Map();
      for (const key of value.fix?.blockerKeys || value.suggestedFix?.blockerKeys || []) keys.set(idOf(key), key);
      for (const link of own.values()) if (!keys.has(link.id)) keys.set(link.id, link.key ?? link.id);
      blockers = [...keys.values()];
    }

    // Correlate a legacy proposal or audit entry with links discovered elsewhere in the view.
    const serialized = JSON.stringify(value) || '';
    const related = [...links.values()].filter((link) => {
      if (own.has(link.id)) return true;
      if (serialized.toLowerCase().includes(link.id.toLowerCase())) return true;
      return [...link.summaries].some((summary) => serialized.toLowerCase().includes(summary.toLowerCase()));
    });
    if (!related.length) {
      const direct = walk(value);
      const graphRecord = [value.id, value.riskId].some((id) => typeof id === 'string' && id.startsWith('overloaded:graph:'));
      if (graphRecord || (Array.isArray(value.evidence?.titles) && value.evidence.graphAssignedCount != null)) {
        const safe = 'Review ' + (direct.issueKey || 'this issue') + ' with the team.';
        if ('explanation' in direct) direct.explanation = safe;
        if ('fixSummary' in direct) direct.fixSummary = safe;
        for (const field of ['fix', 'suggestedFix']) {
          if (direct[field] && typeof direct[field] === 'object') {
            const fix = { ...direct[field], rationale: safe };
            if ('text' in fix) fix.text = safe;
            delete fix.summary;
            direct[field] = fix;
          }
        }
        if (direct.lastError) direct.lastError = 'The previous action failed. Review the proposal and run a new check.';
        if (mode !== 'storage') {
          delete direct.completedOps;
          if (Array.isArray(direct.results)) direct.results = direct.results.map((result) => ({ ok: Boolean(result?.ok) }));
        }
      }
      return direct;
    }
    for (const link of related) {
      if (!blockers.some((blocker) => idOf(blockerKey(blocker)) === link.id)) {
        if (!blockers.length || value.type === 'blocked') blockers = [...blockers, link.key ?? link.id];
      }
    }

    const sensitive = mode === 'storage' || related.some((link) => !(mode === 'read' && visible.has(link.id)));
    const out = walk(value);
    const issue = validKey(value.issueKey) && projectKeyFromIssueKey(value.issueKey) === normalizeProjectKey(projectKey)
      ? value.issueKey
      : (typeof out.issueKey === 'string' && out.issueKey ? out.issueKey : 'This issue');

    if (!sensitive && !(value.type === 'blocked')) return out;

    if (value.type === 'blocked' || value.action == null) {
      const names = blockers.length
        ? [...new Set(blockers.map((blocker) => label(blocker)))].join(', ')
        : RESTRICTED_LINKED_ISSUE;
      const details = blockers.length
        ? [...new Set(blockers.map((blocker) => label(blocker, true)))].join(', ')
        : RESTRICTED_LINKED_ISSUE;

      if (value.type === 'blocked') {
        out.title = issue + ' is blocked by ' + names;
        if ('explanation' in value || mode === 'read') {
          out.explanation = truncate(issue + ' cannot finish while ' + details + ' is still open.', 600);
          if (mode === 'storage' && !('explanation' in value)) delete out.explanation;
        }
      } else if (sensitive && 'title' in value) {
        out.title = issue + ': ' + RESTRICTED_LINKED_ISSUE;
      }

      const safeRationale = value.type === 'blocked'
        ? 'Name the blocker in ' + issue + ' and ask the owner of ' + names + ' for a date.'
        : 'Review ' + issue + ' with the team.';

      for (const field of ['fix', 'suggestedFix']) {
        if (value[field] && typeof value[field] === 'object') {
          const fix = { ...out[field] };
          if ('rationale' in value[field]) {
            fix.rationale = value[field].kind === 'unblock' && value.type === 'blocked'
              ? safeRationale
              : 'Review ' + issue + ' with the team.';
          }
          if ('text' in value[field]) fix.text = 'Review ' + issue + ' with the team.';
          if ('summary' in value[field]) fix.summary = 'Split from ' + issue;
          // Whitelist fix fields: unexpected legacy fields must not carry linked details.
          const allowed = new Set(['kind', 'issueKey', 'projectKey', 'accountId', 'assigneeName', 'rationale',
            'text', 'summary', 'storyPoints', 'splitPoints', 'removeFromSprint', 'blockerKeys']);
          for (const key of Object.keys(fix)) if (!allowed.has(key)) delete fix[key];
          out[field] = fix;
        }
      }
      if ('explanation' in value && value.type !== 'blocked') {
        out.explanation = 'Review ' + issue + ' with the team.';
      }
      if ('fixSummary' in value) {
        const fix = out.fix || out.suggestedFix;
        out.fixSummary = fix ? fixSummary(fix, out) : fallbackExplanation({ ...out, evidence: {} }).fixSummary;
      }
      if (sensitive && value.lastError) out.lastError = 'The previous action failed. Review the proposal and run a new check.';
      if (sensitive && Array.isArray(value.results)) {
        out.results = value.results.map((result) => ({
          ...(result && typeof result.op === 'string' ? { op: scrub(result.op) } : {}),
          ok: Boolean(result?.ok),
        }));
      }
      if (sensitive && 'completedOps' in value) {
        if (mode !== 'storage') delete out.completedOps;
        else if (Array.isArray(value.completedOps)) {
          out.completedOps = value.completedOps.map((entry) => {
            let previous;
            try { previous = JSON.parse(entry.signature); } catch { return walk(entry); }
            const safe = { ...previous };
            if (safe.op === 'comment') safe.text = 'Sprint Sentinel applied an approved fix. Review this issue with the team.';
            if (safe.op === 'create-subtask') {
              safe.summary = 'Split from ' + safe.parentKey;
              safe.description = 'Split approved work from ' + safe.parentKey + '.';
            }
            return {
              index: entry.index,
              signature: JSON.stringify(safe),
              result: { op: safe.op, ok: true },
            };
          });
        }
      }
    }
    return out;
  }

  // Find record boundaries so nested evidence is not rewritten independently.
  function visit(value, fieldName = '') {
    if (Array.isArray(value)) return value.map((item) => visit(item, fieldName));
    if (!value || typeof value !== 'object') return walk(value);
    const isRecord = typeof value.type === 'string' && ('issueKey' in value || 'title' in value)
      || ('proposalId' in value && 'action' in value)
      || ('riskId' in value && ('fix' in value || 'status' in value))
      || (typeof value.action === 'string' && 'outcome' in value);
    if (isRecord) {
      if (typeof value.action === 'string' && 'outcome' in value) {
        const out = walk(value);
        const serialized = JSON.stringify(value).toLowerCase();
        const relevant = (mode === 'storage' ? [...links.values()] : hidden).some((link) =>
          serialized.includes(link.id.toLowerCase())
          || [...link.summaries].some((summary) => serialized.includes(summary.toLowerCase())));
        if (relevant && (value.action === 'dismiss' || value.outcome === 'error')) {
          out.detail = value.outcome === 'error' ? 'Action failed.' : 'Proposal dismissed.';
        }
        return out;
      }
      return rewriteRecord(value);
    }
    if (links.size === 0) return walk(value);
    const out = {};
    for (const [field, child] of Object.entries(value)) {
      const outputField = scrub(field);
      if (outputField === '__proto__') continue;
      if (BLOCKER_FIELDS.has(field) || field === 'blockerKeys' || field === 'inwardIssue' || field === 'outwardIssue') {
        out[outputField] = walk({ [field]: child })[scrub(field)];
      } else {
        out[outputField] = visit(child, field);
      }
    }
    return out;
  }

  return visit(data);
}
