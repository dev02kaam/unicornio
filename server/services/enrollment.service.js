const { randomUUID } = require('node:crypto');
const { database } = require('../config/database');
const { env } = require('../config/env');
const { loadOrganizationCollections } = require('../repositories/dashboard-read.repository');
const { AppError } = require('../utils/errors');
const { key, permissionChange, recordPermission } = require('./external-permissions.service');
const { columnsFor, readCsv } = require('../utils/enrollment-csv');
const { familyStudentIds } = require('../models/user.model');
const { activeStudentCenter } = require('../utils/organization.helpers');
const { relationshipFor, storedRelationship } = require('../utils/family-relationships');
const { planEnrollment } = require('./enrollment-plan');
const example = require('./enrollment-example');

const missing = () => new AppError('Grupo o alumno no disponible en tu ámbito.',404);
const stale = () => new AppError('Los datos han cambiado. Revisa la vista previa y vuelve a confirmar.',409);

function run(actor, action, {write = false, importRows, groupId} = {}) {
  if (!['ADMIN','PROFESSIONAL'].includes(actor.role)) throw missing();
  async function load(client,state,patch) {
    if (write) await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    const demo = env.appProfile === 'demo';
    const org = state || await loadOrganizationCollections(client);
    const members = org.userGroupAssignments.filter((a) => a.isActive);
    const scope = new Set(members.filter((a) => a.userId === actor.id && ['PROFESSIONAL','PROFESIONAL'].includes(a.role)).map((a) => a.groupId));
    const activeCenters = new Set(org.centers.filter((c) => c.isActive).map((c) => c.id));
    const allowed = org.groups.filter((g) => g.isActive && activeCenters.has(g.centerId) && (actor.role === 'ADMIN' || scope.has(g.id)));
    const data = { centers:[...org.centers],groups:[...org.groups],years:[...org.academicYears],allowed };
    if (!importRows && !groupId) return action(client,data,patch);
    if (groupId && !allowed.some((g) => g.id === groupId)) {
      if (importRows) throw new AppError('Selecciona uno de tus grupos activos.',403);
      throw missing();
    }
    const memberRows = members.filter((a) => a.role === 'ALUMNO' && (!groupId || a.groupId === groupId));
    data.memberships = new Set(memberRows.map((a) => key(a.userId,a.groupId)));
    if (!importRows) {
      const students = new Set(memberRows.map((a) => a.userId));
      data.users = new Map(org.users.filter((u) => students.has(u.id)).map((u) => [u.id,u]));
      data.referencesByStudent = new Map((await client.query('select student_id,reference from unicornio_enrollment_references where student_id=any($1::text[])',
        [[...students]])).rows.map((r) => [r.student_id,r.reference]));
      const center = allowed.find((g) => g.id === groupId).centerId;
      const permissionRows = (await client.query(`select student_id,center_id,status,effective_date::text as date,evidence,source,revision
        from unicornio_external_permissions where center_id=$1 and student_id=any($2::text[])`,[center,[...students]])).rows;
      data.permissions = new Map(permissionRows.map((r) => [key(r.student_id,r.center_id),r]));
      return action(client,data,patch);
    }
    const identifiers = importRows.map((r) => r.values.id_alumno);
    const emails = importRows.map((r) => r.values.email_tutor?.toLowerCase()).filter(Boolean);
    const refs = await client.query('select reference,student_id from unicornio_enrollment_references where reference=any($1::text[])',
      [identifiers.map((id) => id.normalize('NFC').toLocaleLowerCase('es'))]);
    const targets = [...identifiers,...refs.rows.map((r) => r.student_id)];
    const users = demo ? org.users : (await client.query(`select public_id as id,name,email,role,status='ACTIVE' as "isActive",
      birth_date::text as "birthDate" from unicornio_users where public_id::text=any($1::text[]) or lower(email)=any($2::text[])`,[targets,emails])).rows;
    const relations = demo ? users.filter((u) => u.role === 'FAMILY').flatMap((f) =>
      familyStudentIds(f).map((s) => [key(f.id,s),relationshipFor(f,s)])) :
      (await client.query(`select f.public_id as f,s.public_id as s,l.relationship from unicornio_family_links l join unicornio_users f on f.id=l.family_user_id
       join unicornio_users s on s.id=l.student_user_id where lower(f.email)=any($1::text[]) and l.active_from<=now()
       and (l.active_until is null or l.active_until>now())`,[emails])).rows.map((r) => [key(r.f,r.s),storedRelationship(r.relationship)]);
    const permissions = await client.query(`select student_id,center_id,status,effective_date::text as date,evidence,source,revision
      from unicornio_external_permissions where student_id=any($1::text[])`,[targets]);
    Object.assign(data,{
      users:new Map(users.map((u) => [u.id,u])),byEmail:new Map(users.map((u) => [u.email.toLowerCase(),u])),
      refs:new Map(refs.rows.map((r) => [r.reference,r.student_id])), links:new Map(relations),
      permissions:new Map(permissions.rows.map((r) => [key(r.student_id,r.center_id),r])) });
    return action(client,data,patch);
  }
  if (env.appProfile === 'demo' && write) return database.demoOrganizationTransaction(load);
  return database.transaction((client) => load(client,env.appProfile === 'demo' ? database.state : null));
}

function options(actor) {
  return run(actor,async (client,data) => ({columns:columnsFor(actor.role),role:actor.role,
    demo:await example.options(client,actor,database.state),groups:data.allowed.map((g) => ({
    id:g.id,label:[data.centers.find((c) => c.id === g.centerId)?.name,g.name,data.years.find((y) => y.id === g.academicYearId)?.label].filter(Boolean).join(' · ')
  }))}));
}

function roster(actor,groupId) {
  return run(actor,(_c,data) => {
    const group = data.allowed.find((g) => g.id === groupId);
    if (!group) throw missing();
    return [...data.users.values()].filter((u) => u.isActive && u.role === 'STUDENT' && data.memberships.has(key(u.id,groupId)))
      .map((u) => {
        const p = data.permissions.get(key(u.id,group.centerId));
        return {id:u.id,reference:data.referencesByStudent.get(u.id) || null,status:p?.status || 'PENDING',date:p?.date || null,revision:p?.revision || null};
      });
  },{groupId});
}

async function familyEvaluationPermissions(actor, studentId = null) {
  if (actor.role !== 'FAMILY') throw new AppError('Ficha de alumno no disponible.', 404);
  if (env.appProfile === 'demo') {
    const linked = new Set(familyStudentIds(actor));
    const students = database.getUsers().filter((user) => user.role === 'STUDENT' && user.isActive
      && linked.has(user.id) && (studentId === null || user.id === studentId));
    if (!students.length) return [];
    const { rows } = await database.query(`select student_id, center_id, status, effective_date::text as date
      from unicornio_external_permissions where student_id=any($1::text[])`, [students.map((s) => s.id)]);
    const permissions = new Map(rows.map((p) => [key(p.student_id,p.center_id),p]));
    return students.map((student) => {
      const center = activeStudentCenter(student);
      const permission = center && permissions.get(key(student.id,center.id));
      return { studentId:student.id, centerName:center?.name ?? null, status:permission?.status || 'PENDING', date:permission?.date || null };
    });
  }

  const { rows } = await database.query(`select distinct s.public_id::text as "studentId", center.name as "centerName",
      coalesce(p.status,'PENDING') as status, p.effective_date::text as date
    from unicornio_family_links link
    join unicornio_users f on f.id=link.family_user_id and f.role='FAMILY' and f.status='ACTIVE'
    join unicornio_users s on s.id=link.student_user_id and s.role='STUDENT' and s.status='ACTIVE'
    left join lateral (
      select a.center_id from unicornio_center_assignments a
      where a.user_id=s.id and a.role='STUDENT' and a.active_from<=now() and (a.active_until is null or a.active_until>now())
      order by a.is_primary desc, a.created_at, a.id limit 1
    ) assigned on true
    left join unicornio_centers center on center.id=assigned.center_id and center.status='ACTIVE'
    left join unicornio_external_permissions p on p.student_id=s.public_id::text and p.center_id=center.public_id::text
    where f.public_id=$1 and ($2::text is null or s.public_id::text=$2)
      and link.active_from<=now() and (link.active_until is null or link.active_until>now())`,
  [actor.id,studentId]);
  return rows;
}

async function familyEvaluationPermission(actor, studentId) {
  const [permission] = await familyEvaluationPermissions(actor,studentId);
  if (!permission) throw new AppError('Ficha de alumno no disponible.', 404);
  const { centerName, status, date } = permission;
  return { centerName, status, date };
}

function updatePermission(actor,input) {
  return run(actor,async (client,data) => {
    const g = data.allowed.find((v) => v.id === input.groupId);
    if (!g || !data.memberships.has(key(input.studentId,g.id)) || !data.users.get(input.studentId)?.isActive) throw missing();
    const previous = data.permissions.get(key(input.studentId,g.centerId));
    if ((previous?.revision || null) !== input.revision) throw stale();
    if (permissionChange(previous,input,true)) await recordPermission(client,actor,input.studentId,g.centerId,input);
    return {status:input.status};
  },{write:true,groupId:input.groupId});
}

function permissionHistory(actor,groupId,studentId) {
  return run(actor,async (client,data) => {
    const group = data.allowed.find((g) => g.id === groupId);
    if (!group || !data.memberships.has(key(studentId,groupId)) || !data.users.get(studentId)?.isActive) throw missing();
    return (await client.query(`select status,effective_date::text as date,source,evidence from unicornio_external_permission_history
      where student_id=$1 and center_id=$2 order by recorded_at desc,revision desc`,[studentId,group.centerId])).rows;
  },{groupId});
}

async function applyPlan(client,patch,actor,ops,data) {
  const ids = new Map(), now = new Date().toISOString();
  const resolve = (id) => ids.get(id) || id;
  const families = new Map();
  for (const {type,item:r} of ops) {
    if (r.id.startsWith('@')) ids.set(r.id,randomUUID());
    const id = resolve(r.id), year = resolve(r.academicYearId), center = resolve(r.centerId), group = resolve(r.groupId);
    const base = {id,isActive:true,createdAt:now,updatedAt:now};
    if (type === 'year') {
      const [a,b] = r.label.split('-');
      const start = a+'-09-01', end = b+'-08-31';
      if (patch) patch('academicYears',{...base,label:r.label,startDate:start,endDate:end,isCurrent:false});
      else await client.query("insert into unicornio_academic_years(public_id,name,starts_on,ends_on,status) values($1,$2,$3,$4,'PLANNED')",[id,r.label,start,end]);
    } else if (type === 'center') {
      if (patch) patch('centers',{...base,name:r.name,code:r.code,country:r.country,region:r.region,province:r.province,city:r.city,academicYearId:year});
      else await client.query(`insert into unicornio_centers(public_id,name,code,country,region,province,city,academic_year_id)
        select $1,$2,$3,$4,$5,$6,$7,id from unicornio_academic_years where public_id=$8`,[id,r.name,r.code,r.country,r.region,r.province,r.city,year]);
    } else if (type === 'group') {
      if (patch) patch('groups',{...base,name:r.name,academicYearId:year,centerId:center});
      else await client.query(`insert into unicornio_groups(public_id,name,center_id,academic_year_id) select $1,$2,c.id,y.id
        from unicornio_centers c,unicornio_academic_years y where c.public_id=$3 and y.public_id=$4`,[id,r.name,center,year]);
    } else if (type === 'student' || type === 'family') {
      const email = r.email || id+'@alumnado.invalid';
      if (patch) patch('users',{...base,name:r.name,email,role:r.role,birthDate:r.birthDate || null,schoolId:center,groupId:group,sessionVersion:1});
      else await client.query('insert into unicornio_users(public_id,name,email,role,birth_date) values($1,$2,$3,$4,$5)',[id,r.name,email,r.role,r.birthDate || null]);
      if (type === 'student') {
        await client.query('insert into unicornio_enrollment_references(reference,student_id) values($1,$2)',[r.reference,id]);
        if (patch) {
          const assignment = {...base,userId:id,role:'ALUMNO',isPrimary:true};
          patch('userCenterAssignments',{...assignment,id:randomUUID(),centerId:center});
          patch('userGroupAssignments',{...assignment,id:randomUUID(),groupId:group});
        } else {
          await client.query(`insert into unicornio_center_assignments(user_id,center_id,role,is_primary)
            select u.id,c.id,'STUDENT',true from unicornio_users u,unicornio_centers c where u.public_id=$1 and c.public_id=$2`,[id,center]);
          await client.query(`insert into unicornio_group_assignments(user_id,group_id,role,is_primary)
            select u.id,g.id,'STUDENT',true from unicornio_users u,unicornio_groups g where u.public_id=$1 and g.public_id=$2`,[id,group]);
        }
      }
    } else if (type === 'updateStudent') {
      if (patch) patch('users',{id,name:r.name,birthDate:r.birthDate,updatedAt:now});
      else await client.query('update unicornio_users set name=$2,birth_date=$3,updated_at=now() where public_id=$1',[id,r.name,r.birthDate]);
    } else if (type === 'link' || type === 'updateRelationship') {
      const f = resolve(r.family), s = resolve(r.student);
      if (patch) {
        const existing = data.users.get(f);
        const children = families.get(f) || new Map(familyStudentIds(existing).map((id) => [id,relationshipFor(existing,id)]));
        children.set(s,r.relationship);
        families.set(f,children);
        const linkedStudentIds = [...children.keys()];
        const familyRelationships = [...children].filter(([,label]) => label).map(([studentId,relationship]) => ({studentId,relationship}));
        patch('users',{id:f,linkedStudentId:linkedStudentIds[0],linkedStudentIds,familyRelationships});
      } else if (type === 'link') {
        await client.query(`insert into unicornio_family_links(family_user_id,student_user_id,relationship)
          select f.id,s.id,$3 from unicornio_users f,unicornio_users s where f.public_id=$1 and s.public_id=$2`,[f,s,r.relationship]);
      } else {
        await client.query(`update unicornio_family_links l set relationship=$3 from unicornio_users f,unicornio_users s
          where l.family_user_id=f.id and l.student_user_id=s.id and f.public_id=$1 and s.public_id=$2
          and l.active_from<=now() and (l.active_until is null or l.active_until>now())`,[f,s,r.relationship]);
      }
    } else if (type === 'permission') await recordPermission(client,actor,resolve(r.student),resolve(r.center),r);
  }
}

function importCsv(actor,input,confirm) {
  const rows = readCsv(input.csv,actor.role);
  return run(actor,async (client,data,patch) => {
    const {ops,preview} = planEnrollment(actor,data,input.groupId,rows);
    if (confirm) {
      if (!preview.valid || preview.token !== input.token) throw stale();
      await applyPlan(client,patch,actor,ops,data);
    }
    return preview;
  },{write:confirm,importRows:rows,groupId:input.groupId});
}

function importExample(actor, token) {
  // El servidor fija todo el contenido y el destino. El navegador solo confirma la vista previa.
  const rows = example.prepare(actor);
  return run(actor,async (client,data,patch) => {
    const {ops,preview} = planEnrollment({id:actor.id,role:'ADMIN'},data,null,rows);
    const professional = example.checkPlan(actor,rows,preview);
    if (token !== undefined) {
      if (preview.token !== token) throw stale();
      await example.install(client,patch,professional,(record) => applyPlan(client,record,actor,ops,data));
    }
    return preview;
  },{write:token !== undefined,importRows:rows});
}

module.exports = { options, roster, familyEvaluationPermission, familyEvaluationPermissions, permissionHistory,
  updatePermission, importCsv, importExample, exampleCredentials:example.credentials, resetExample:example.reset };
