// One general permission per learner and one per campaign. A newer decision
// under an obsolete legal text cannot supersede a decision under the active text.
function summarizeRosterPermissions(records, activeVersions, now = Date.now()) {
  const learners = new Map();
  for (const row of records) {
    if (!learners.has(row.studentId)) learners.set(row.studentId, new Map());
    const scopes = learners.get(row.studentId);
    const scope = row.campaignId || null;
    const previous = scopes.get(scope);
    const currentText = activeVersions.has(row.legalTextVersionId);
    const updated = Date.parse(row.updatedAt || row.createdAt) || 0;
    const expired = !currentText || (row.expiresAt && Date.parse(row.expiresAt) <= now);
    const status = expired && ['ACCEPTED', 'PENDING'].includes(row.status) ? 'EXPIRED' : row.status;
    if (previous && (previous.currentText > currentText
      || (previous.currentText === currentText && (previous.updated > updated
        || (previous.updated === updated && status === 'ACCEPTED'))))) continue;
    scopes.set(scope, { status, currentText, updated });
  }
  const result = new Map();
  for (const [id, scopes] of learners) {
    const campaigns = {};
    for (const [scope, { status }] of scopes) {
      if (scope) campaigns[status] = (campaigns[status] || 0) + 1;
    }
    result.set(id, { general: scopes.get(null)?.status || 'UNRECORDED', campaigns });
  }
  return result;
}

module.exports = { summarizeRosterPermissions };
