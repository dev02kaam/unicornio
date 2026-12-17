const { randomUUID } = require('node:crypto');
const { env } = require('../config/env');
const { database } = require('../config/database');
const { centerCode, centerName, exampleRows } = require('../data/demoEnrollment');
const { familyStudentIds } = require('../models/user.model');
const { relationshipFor } = require('../utils/family-relationships');
const { AppError } = require('../utils/errors');
const { today } = require('./external-permissions.service');
const access = require('./demo-student-access');

const isDemoProfessional = (user) => user.role === 'PROFESSIONAL' && user.id === '6'
  && user.email === 'profesional@unicornio.local' && user.isActive;
const unavailable = () => new AppError('Demostración no disponible.',404);
const conflict = () => new AppError('El centro de ejemplo tiene datos o vínculos ajenos a la demostración. Se ha conservado todo.',409);

function allowed(actor, config = env) {
  return config.appProfile === 'demo' && !config.realDataPilotEnabled
    && (actor.role === 'ADMIN' || isDemoProfessional(actor));
}

function scenario(actor, state) {
  if (!allowed(actor)) return null;
  const professional = state.users.find(isDemoProfessional);
  if (!professional) return null;
  const center = state.centers.find((c) => c.demoEnrollmentId);
  if (center && actor.role === 'PROFESSIONAL') {
    const assigned = new Set(state.userGroupAssignments.filter((a) =>
      a.isActive && a.userId === professional.id && a.role === 'PROFESSIONAL').map((a) => a.groupId));
    if (state.groups.some((g) => g.demoEnrollmentId === center.demoEnrollmentId && !assigned.has(g.id))) return null;
  }
  return { professional, center };
}

function requireEmptyScenario(actor) {
  const current = scenario(actor,database.state);
  if (!current) throw unavailable();
  if (current.center) throw new AppError('El ejemplo ya está cargado. Actualiza la página.',409);
  return current.professional;
}

function prepare(actor) {
  requireEmptyScenario(actor);
  const state = database.state;
  const year = state.academicYears.find((y) => y.isActive && y.isCurrent) || state.academicYears.find((y) => y.isActive);
  if (!year) throw new AppError('Falta un curso académico activo para la demostración.',409);
  return exampleRows(year.label,today());
}

function checkPlan(actor, rows, preview) {
  const professional = requireEmptyScenario(actor);
  // Ninguna coincidencia puede convertir una fila de ejemplo en una edición de datos existentes.
  const expected = new Set(rows.map((r) => r.values.email_tutor)).size;
  if (!preview.valid || preview.counts.center !== 1 || preview.counts.group !== 3 || preview.counts.year
      || preview.counts.student !== 75 || preview.counts.family !== expected
      || database.state.centers.some((c) => c.code === centerCode)) throw conflict();
  return professional;
}

async function install(client, patch, professional, apply) {
  const demoEnrollmentId = randomUUID();
  const now = new Date().toISOString();
  const pupils = [];
  await apply((name,fields) => {
    const record = {...fields,demoEnrollmentId};
    patch(name,record);
    if (name === 'users' && record.role === 'STUDENT') pupils.push(record);
    if (name !== 'centers' && name !== 'groups') return;
    const center = name === 'centers';
    patch(center ? 'userCenterAssignments' : 'userGroupAssignments', {
      id: randomUUID(), userId:professional.id, role:'PROFESSIONAL', isActive:true, isPrimary:false,
      createdAt:now, updatedAt:now, demoEnrollmentId, [center ? 'centerId' : 'groupId']:fields.id,
    });
  });
  await access.provision(client,patch,demoEnrollmentId,pupils,database.state.users,{importing:true});
}

async function options(client, actor, state) {
  const current = scenario(actor,state);
  if (!current) return null;
  const { center } = current;
  if (!center) return {centerName};
  const scenarioId = center.demoEnrollmentId;
  const owned = (r) => r.demoEnrollmentId === scenarioId;
  const groups = new Map(state.groups.filter(owned).map((g) => [g.id,g.name]));
  const users = state.users.filter(owned);
  const pupils = users.filter((u) => u.role === 'STUDENT');
  const guardians = new Map();
  for (const family of users.filter((u) => u.role === 'FAMILY')) {
    for (const id of familyStudentIds(family)) {
      if (!guardians.has(id)) guardians.set(id,[]);
      guardians.get(id).push({name:family.name,relationship:relationshipFor(family,id)});
    }
  }
  const permissions = await client.query(`select r.student_id,r.reference,p.status from unicornio_enrollment_references r
    left join unicornio_external_permissions p on p.student_id=r.student_id and p.center_id=$1
    where r.student_id=any($2::text[])`,[center.id,pupils.map((s) => s.id)]);
  const records = new Map(permissions.rows.map((r) => [r.student_id,r]));
  const students = pupils.filter((s) => groups.has(s.groupId)).map((s) => ({
    id:s.id, student:s.name, reference:records.get(s.id)?.reference, group:groups.get(s.groupId),groupId:s.groupId,
    status:records.get(s.id)?.status || 'PENDING',guardians:guardians.get(s.id) || [],
  }));
  return {centerName:center.name, centerId:center.id, scenarioId, students};
}

function credentials(actor, scenarioId) {
  if (!allowed(actor)) throw unavailable();
  return database.demoOrganizationTransaction(async (client,state,patch) => {
    await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    const demo = await options(client,actor,state);
    if (!demo) throw unavailable();
    if (demo.scenarioId !== scenarioId) throw new AppError('La demostración ha cambiado. Actualiza la página.',409);
    const members = new Map(state.userGroupAssignments.filter((a) => a.isActive && a.role === 'ALUMNO'
      && a.demoEnrollmentId === scenarioId).map((a) => [a.userId,a.groupId]));
    const pupils = state.users.filter((s) => s.demoEnrollmentId === scenarioId && s.role === 'STUDENT'
      && s.isActive && s.schoolId === demo.centerId && members.get(s.id) === s.groupId);
    // Las demostraciones anteriores se completan sin volver a crear alumnos ni tocar sus permisos.
    const accounts = await access.provision(client,patch,scenarioId,pupils,state.users);
    const users = new Map(pupils.map((s) => [s.id,s]));
    const byId = new Map(accounts.map((a) => [a.id,a]));
    return demo.students.filter((s) => users.has(s.id)).map((s) => {
      const user = users.get(s.id);
      const account = byId.get(s.id);
      const initial = account && account.version === (user.sessionVersion || 1)
        && (account.email === user.email || !user.passwordHash);
      return {student:s.student, group:s.group, status:s.status,
        email:initial ? account.email : user.email, password:initial ? account.password : null};
    });
  });
}

async function reset(actor, scenarioId) {
  if (!allowed(actor)) throw unavailable();
  return database.demoOrganizationTransaction(async (client,state,patch) => {
    await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    const current = scenario(actor,state);
    if (!current) throw unavailable();
    const { center } = current;
    if (!center || center.demoEnrollmentId !== scenarioId) throw new AppError('La demostración ha cambiado. Actualiza la página.',409);
    const owned = (r) => r.demoEnrollmentId === scenarioId;
    const groups = new Set(state.groups.filter(owned).map((g) => g.id));
    const users = new Set(state.users.filter(owned).map((u) => u.id));
    const students = new Set(state.users.filter((u) => owned(u) && u.role === 'STUDENT').map((u) => u.id));
    // Evitar que el borrado en cascada alcance altas manuales, traslados o familias compartidas.
    if (groups.size !== 3 || students.size !== 75
        || state.groups.some((g) => owned(g) !== (g.centerId === center.id))
        || state.userGroupAssignments.some((a) => !owned(a) && (users.has(a.userId) || groups.has(a.groupId)))
        || state.userCenterAssignments.some((a) => !owned(a) && (users.has(a.userId) || a.centerId === center.id))
        || state.users.some((u) => familyStudentIds(u).some((id) => owned(u) !== students.has(id)))
        || state.consents.some((c) => c.centerId === center.id || users.has(c.studentId) || users.has(c.familyUserId))) throw conflict();
    const ids = [...students];
    const campaigns = await client.query(`select id,group_id from unicornio_questionnaire_campaigns
      where center_id=$1 for update`,[center.id]);
    if (campaigns.rows.some((c) => !groups.has(c.group_id))) throw conflict();
    const campaignIds = campaigns.rows.map((c) => c.id);
    const other = await client.query(`select 1 from unicornio_questionnaire_participants
      where (campaign_id=any($1::text[])) <> (student_id=any($2::text[]))
      union all select 1 from unicornio_external_permissions
      where (center_id=$3) <> (student_id=any($2::text[])) limit 1`,[campaignIds,ids,center.id]);
    if (other.rowCount) throw conflict();
    await access.removeSheet(client,scenarioId);
    await client.query('delete from unicornio_questionnaire_campaigns where center_id=$1 and id=any($2::text[])',[center.id,campaignIds]);
    await client.query('delete from unicornio_external_permission_history where center_id=$1 and student_id=any($2::text[])',[center.id,ids]);
    await client.query('delete from unicornio_external_permissions where center_id=$1 and student_id=any($2::text[])',[center.id,ids]);
    await client.query('delete from unicornio_enrollment_references where student_id=any($1::text[])',[ids]);
    for (const name of ['centers','groups','users','userCenterAssignments','userGroupAssignments']) {
      for (const record of state[name].filter(owned)) patch.remove(name,record.id);
    }
    return {reset:true};
  });
}

module.exports = {allowed, prepare, checkPlan, install, credentials, options, reset};
