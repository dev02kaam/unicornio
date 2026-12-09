const { createHash } = require('node:crypto');

const levels = [
  ['country', 'País'], ['region', 'Comunidad o región'], ['province', 'Provincia'], ['city', 'Municipio'],
];

function territoryPath(center) {
  const path = [];
  return levels.map(([field, label]) => {
    const value = center[field]?.trim().replace(/\s+/gu, ' ') || null;
    path.push(value?.normalize('NFC').toLocaleLowerCase('es') || null);
    const key = createHash('sha256').update(JSON.stringify(path)).digest('hex').slice(0, 32);
    return { key: field + ':' + key, label, name: value || label + ' sin indicar' };
  });
}

function refreshDatedPlacements(state, now = Date.now()) {
  const changed = new Set();
  const active = {};
  for (const name of ['userCenterAssignments', 'userGroupAssignments']) {
    active[name] = new Map();
    for (const row of state[name]) {
      if (row.startsAt || row.endsAt) {
        changed.add(row.userId);
        row.isActive = (!row.startsAt || Date.parse(row.startsAt) <= now) && (!row.endsAt || Date.parse(row.endsAt) > now);
      }
      if (row.isActive && (!active[name].has(row.userId) || row.isPrimary)) {
        active[name].set(row.userId, row);
      }
    }
  }
  for (const user of state.users) {
    if (!changed.has(user.id)) continue;
    user.schoolId = active.userCenterAssignments.get(user.id)?.centerId || null;
    user.groupId = active.userGroupAssignments.get(user.id)?.groupId || null;
  }
}

module.exports = { territoryPath, refreshDatedPlacements };
