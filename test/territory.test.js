const test = require('node:test');
const assert = require('node:assert/strict');
const { territoryPath, refreshDatedPlacements } = require('../server/utils/territory');
const { summarizeRosterPermissions } = require('../server/utils/roster-permissions');

test('el listado distingue el permiso general y las campañas, incluidas revocaciones y caducidades', () => {
  const record = { studentId: 's', legalTextVersionId: 'v1', status: 'ACCEPTED', updatedAt: '2026-03-01' };
  const states = summarizeRosterPermissions([record, { ...record, legalTextVersionId: 'antigua', updatedAt: '2026-12-01', status: 'PENDING' },
    { ...record, campaignId: 'c1' }, { ...record, campaignId: 'c1', status: 'REVOKED', updatedAt: '2026-04-01' },
    { ...record, campaignId: 'c2', expiresAt: '2026-09-01' }, { ...record, studentId: 'otro', legalTextVersionId: 'antigua' }],
  new Set(['v1']), Date.parse('2026-12-09'));
  assert.deepEqual(states.get('s'), { general: 'ACCEPTED', campaigns: { REVOKED: 1, EXPIRED: 1 } });
  assert.deepEqual(states.get('otro'), { general: 'EXPIRED', campaigns: {} });
});

test('el municipio conserva su rama, incluso con provincias homónimas o datos sin completar', () => {
  const place = { country: 'España', region: '', province: 'Provincia', city: 'Vila Real' };
  assert.equal(territoryPath(place)[1].name, 'Comunidad o región sin indicar');
  assert.equal(territoryPath(place)[3].key, territoryPath({ ...place, city: ' VILA   REAL ' })[3].key);
  assert.notEqual(territoryPath(place)[3].key, territoryPath({ ...place, country: 'Portugal' })[3].key);
});

test('el traslado programado cambia ambas asignaciones en la fecha efectiva y tras reiniciar', () => {
  const date = '2027-01-03T23:00:00.000Z';
  const state = { users: [{ id: 's', schoolId: 'original', groupId: 'a' }],
    userCenterAssignments: [{ userId: 's', centerId: 'original', isPrimary: true, isActive: true, endsAt: date },
      { userId: 's', centerId: 'nuevo', isPrimary: true, isActive: false, startsAt: date }],
    userGroupAssignments: [{ userId: 's', groupId: 'a', isPrimary: true, isActive: true, endsAt: date },
      { userId: 's', groupId: 'b', isPrimary: true, isActive: false, startsAt: date }] };
  refreshDatedPlacements(state, Date.parse(date) - 1);
  assert.deepEqual(state.users[0], { id: 's', schoolId: 'original', groupId: 'a' });
  refreshDatedPlacements(state, Date.parse(date));
  assert.deepEqual(state.users[0], { id: 's', schoolId: 'nuevo', groupId: 'b' });
  const restored = structuredClone(state);
  restored.users[0].groupId = 'a';
  refreshDatedPlacements(restored, Date.parse(date) + 60_000);
  assert.deepEqual(restored, state);
});
