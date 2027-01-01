// The digest combines data from several Jira projects, so Teamwork Graph must not show it
// to the whole workspace. Only the Jira admin who last saved settings or published a digest can read it.
export function buildDigestDocument({ id, title, text, url, now, sequence, readerAccountId }) {
  if (!url) throw new Error('A page URL is required before a digest can enter Teamwork Graph.');
  if (typeof readerAccountId !== 'string' || !readerAccountId.trim()) {
    throw new Error('A Jira admin account is required before a digest can enter Teamwork Graph.');
  }
  const timestamp = now || new Date().toISOString();
  return {
    schemaVersion: '1.0',
    id,
    updateSequenceNumber: sequence || Date.parse(timestamp) || Date.now(),
    displayName: title,
    url,
    createdAt: timestamp,
    lastUpdatedAt: timestamp,
    permissions: [{
      accessControls: [{ principals: [{ type: 'USER', atlassianAccountId: readerAccountId.trim() }] }],
    }],
    'atlassian:document': {
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: String(text || '').slice(0, 20000) },
    },
  };
}
