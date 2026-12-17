const { randomUUID } = require('node:crypto');
const { database } = require('../config/database');
const { env } = require('../config/env');
const { loadOrganizationCollections, loadRosterConsents } = require('../repositories/dashboard-read.repository');
const { summarizeRosterPermissions } = require('../utils/roster-permissions');
const { familyStudentIds } = require('../models/user.model');
const { territoryPath } = require('../utils/territory');
const { AppError } = require('../utils/errors');

const missing = () => new AppError('No disponible en tu ámbito de acceso.', 404);
const conflict = () => new AppError('La asignación ha cambiado. Vuelve a abrir la ficha del alumno.', 409);

function run(action, { write = false, lockStudent } = {}) {
  if (env.appProfile === 'demo' && write) return database.demoOrganizationTransaction(action);
  return database.transaction(async (client) => {
    if (env.appProfile === 'demo') return action(client, database.state);
    if (write) await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    if (lockStudent) await client.query('select id from unicornio_users where public_id::text=$1 for update', [lockStudent]);
    return action(client, await loadOrganizationCollections(client));
  });
}

function activeIds(rows, actor, field) {
  return new Set(rows.filter((a) => a.isActive && a.userId === actor.id).map((a) => a[field]));
}

function access(actor, state) {
  const school = actor.role === 'SCHOOL';
  const admin = actor.role === 'ADMIN';
  const centerIds = activeIds(state.userCenterAssignments, actor, 'centerId');
  const groupIds = activeIds(state.userGroupAssignments, actor, 'groupId');
  const manages = (id) => admin || (school && centerIds.has(id));
  const activeCenters = new Set(state.centers.filter((c) => c.isActive).map((c) => c.id));
  const groups = state.groups.filter((g) => g.isActive && activeCenters.has(g.centerId)
    && (manages(g.centerId) || (!school && groupIds.has(g.id))));
  const parents = new Set(groups.map((g) => g.centerId));
  const centers = state.centers.filter((c) => c.isActive && (manages(c.id) || parents.has(c.id)));
  const managesGroups = (id) => manages(id) || (actor.role === 'TEACHER' && centerIds.has(id));
  return { manages, managesGroups, groups, centers };
}

function directory(actor) {
  return run((_client, state) => {
    const { centers, groups, managesGroups } = access(actor, state);
    const years = new Map(state.academicYears.map((y) => [y.id, y.label]));
    const byName = (a, b) => a.name.localeCompare(b.name, 'es', { numeric: true });
    return centers.sort(byName).map(({ id, name, country, region, province, city }) => ({
      id, name, country, region, province, city, canManageGroups: managesGroups(id),
      path: territoryPath({ country, region, province, city }),
      groups: groups.filter((g) => g.centerId === id).sort(byName).map((g) => ({
        id: g.id, name: g.name, code: g.code, stage: g.stage, course: g.course, shift: g.shift,
        ...(env.appProfile === 'demo' && g.demoEnrollmentId ? {demoAccounts:true} : {}),
        academicYear: years.get(g.academicYearId) || null,
      })),
    }));
  });
}

function setLocation(id, location) {
  return run(async (client, state, patch) => {
    if (!state.centers.some((c) => c.id === id)) throw missing();
    if (patch) patch('centers', { id, ...location });
    else await client.query('update unicornio_centers set country=$2,region=$3,province=$4,city=$5,updated_at=now() where public_id=$1',
      [id, location.country, location.region, location.province, location.city]);
    return { id };
  }, { write: true });
}

async function demoRosterConsents(client, state, group, students) {
  const families = new Map(state.users.filter((u) => u.isActive && u.role === 'FAMILY').map((u) => [u.id, new Set(familyStudentIds(u))]));
  const { rows } = await client.query('select id from unicornio_questionnaire_campaigns where group_id=$1 and center_id=$2',
    [group.id, group.centerId]);
  const campaigns = new Set(rows.map((c) => c.id));
  const records = state.consents.filter((c) => c.centerId === group.centerId && students.has(c.studentId)
    && families.get(c.familyUserId)?.has(c.studentId) && (!c.campaignId || campaigns.has(c.campaignId)));
  return { records, activeVersions: new Set(state.legalTextVersions.filter((v) => v.isActive).map((v) => v.id)) };
}

function roster(actor, groupId) {
  return run(async (client, state) => {
    const group = access(actor, state).groups.find((g) => g.id === groupId);
    if (!group) throw missing();
    const assigned = new Set(state.userGroupAssignments.filter((a) => a.isActive && a.groupId === groupId && a.role === 'ALUMNO').map((a) => a.userId));
    const students = state.users.filter((u) => assigned.has(u.id) && u.isActive && u.role === 'STUDENT')
      .map((u) => u.id).sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
    if (!students.length) return [];
    const { records, activeVersions } = env.appProfile === 'demo'
      ? await demoRosterConsents(client, state, group, new Set(students))
      : await loadRosterConsents(client, actor, group, students);
    const permissions = summarizeRosterPermissions(records, activeVersions);
    const external = new Map((await client.query(`select student_id,status from unicornio_external_permissions
      where center_id=$1 and student_id=any($2::text[])`, [group.centerId,students])).rows.map((r) => [r.student_id,r.status]));
    return students.map((id) => {
      const previous = permissions.get(id) || { general:'UNRECORDED', campaigns:{} };
      return { id, permissions:previous, evaluationPermission:external.get(id) || 'PENDING' };
    });
  });
}

function placement(rows, student, key) {
  const active = rows.filter((a) => a.userId === student && a.isActive && a.role === 'ALUMNO');
  return (active.find((a) => a.isPrimary) || active[0])?.[key] || null;
}

async function profile(client, state, actor, id) {
  const user = state.users.find((u) => u.id === id && u.role === 'STUDENT' && u.isActive);
  const rights = access(actor, state);
  const centerId = placement(state.userCenterAssignments, id, 'centerId') || user?.schoolId || null;
  const groupId = placement(state.userGroupAssignments, id, 'groupId') || user?.groupId || null;
  if (!user || !rights.manages(centerId)) throw missing();
  const { rows } = await client.query(`select id, origin_center, origin_group, destination_center, destination_group,
      effective_date::text as date, origin_name as origin, destination_name as destination,
      effective_date > (now() at time zone 'Europe/Madrid')::date as scheduled
    from unicornio_student_transfers where student_id=$1 order by effective_date desc, recorded_at desc`, [id]);
  return { rights, centerId, groupId, rows };
}

function placementName(state, center, group) {
  return [state.centers.find((c) => c.id === center)?.name, state.groups.find((g) => g.id === group)?.name]
    .filter(Boolean).join(' · ') || 'Sin asignación';
}

function student(actor, id) {
  return run(async (client, state) => {
    const { rights, centerId, groupId, rows } = await profile(client, state, actor, id);
    return { id, centerId, groupId, current: placementName(state, centerId, groupId),
      revision: rows[0]?.id || null, history: rows.filter((r) => rights.manages(r.origin_center) || rights.manages(r.destination_center))
        .map(({ date, origin, destination, scheduled }) => ({ date, origin, destination, scheduled })) };
  });
}

const assignments = [
  { collection: 'userCenterAssignments', field: 'centerId', table: 'center', targetTable: 'centers' },
  { collection: 'userGroupAssignments', field: 'groupId', table: 'group', targetTable: 'groups' },
];

async function changeAssignments(client, state, patch, studentId, before, after, effectiveAt) {
  for (const { collection, field, table, targetTable } of assignments) {
    if (before[field] === after[field]) continue;
    const replaced = new Set([before[field], after[field]].filter(Boolean));
    if (field === 'groupId' && before.centerId !== after.centerId) {
      for (const group of state.groups) if (group.centerId === before.centerId) replaced.add(group.id);
    }
    if (patch) {
      for (const row of state[collection].filter((a) => a.userId === studentId && a.role === 'ALUMNO'
          && replaced.has(a[field]) && (a.isActive || (a.startsAt && Date.parse(a.startsAt) <= effectiveAt.getTime()))
          && (!a.endsAt || Date.parse(a.endsAt) > effectiveAt.getTime()))) {
        patch(collection, { id: row.id, endsAt: effectiveAt.toISOString() });
      }
      patch(collection, { id: randomUUID(), userId: studentId, [field]: after[field], role: 'ALUMNO', isPrimary: true,
        isActive: false, startsAt: effectiveAt.toISOString(), createdAt: new Date().toISOString() });
    } else {
      await client.query(`update unicornio_${table}_assignments a set active_until=greatest($2, a.active_from+interval '1 microsecond')
        from unicornio_users u,unicornio_${targetTable} t where a.user_id=u.id and u.public_id=$1 and a.role='STUDENT'
        and a.${table}_id=t.id and t.public_id::text=any($3::text[])
        and a.active_from <= $2 and (a.active_until is null or a.active_until > $2)`, [studentId, effectiveAt, [...replaced]]);
      await client.query(`insert into unicornio_${table}_assignments (user_id,${table}_id,role,is_primary,active_from)
        select u.id,t.id,'STUDENT',true,$3 from unicornio_users u,unicornio_${targetTable} t
        where u.public_id=$1 and t.public_id=$2`, [studentId, after[field], effectiveAt]);
    }
  }
}

function transfer(actor, id, input) {
  return run(async (client, state, patch) => {
    const data = await profile(client, state, actor, id);
    const latest = data.rows[0];
    const replay = data.rows.find((row) => row.id === input.requestId);
    if (replay) {
      if (replay.date !== input.date || replay.destination_group !== input.groupId || replay.destination_center !== input.centerId) throw conflict();
      return { id: replay.id };
    }
    if ((latest?.id || null) !== input.revision || input.originCenter !== data.centerId || input.originGroup !== data.groupId) throw conflict();
    const before = latest?.scheduled ? { centerId: latest.destination_center, groupId: latest.destination_group } : data;
    if (!data.rights.manages(before.centerId) || !data.rights.manages(input.centerId)) throw missing();
    if (!data.rights.centers.some((c) => c.id === input.centerId)
      || !data.rights.groups.some((g) => g.id === input.groupId && g.centerId === input.centerId)) throw missing();
    if (before.groupId === input.groupId && before.centerId === input.centerId) throw new AppError('Elige un destino distinto del origen.', 400);
    if (latest && (input.date < latest.date || (latest.scheduled && input.date === latest.date))) {
      throw new AppError('La fecha debe respetar el orden de los traslados ya registrados.', 409);
    }
    const { rows: [clock] } = await client.query("select greatest(clock_timestamp(), $1::date::timestamp at time zone 'Europe/Madrid') as instant", [input.date]);
    await changeAssignments(client, state, patch, id, before, input, clock.instant);
    await client.query(`insert into unicornio_student_transfers
      (id,student_id,actor_id,origin_center,origin_group,destination_center,destination_group,origin_name,destination_name,effective_date)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [input.requestId, id, actor.id, before.centerId, before.groupId,
      input.centerId, input.groupId, placementName(state, before.centerId, before.groupId),
      placementName(state, input.centerId, input.groupId), input.date]);
    return { id: input.requestId };
  }, { write: true, lockStudent: id });
}

module.exports = { directory, setLocation, roster, student, transfer };
