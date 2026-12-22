const { database } = require('../config/database');
const { AppError } = require('../utils/errors');
const { hashPassword } = require('../services/password.service');
const { saveFamilyUser } = require('./family-users.repository');

async function lockUser(client, id) {
  const { rows: [user] } = await client.query(`select id, public_id, legacy_id, role, email,
    birth_date::text, age_range, status from unicornio_users where public_id::text=$1 for update`, [id]);
  if (!user) throw new AppError('Usuario no encontrado.', 404);
  if (user.status !== 'ACTIVE') throw new AppError('La cuenta está inactiva.', 409);
  return user;
}

async function audit(client, actor, action, id) {
  await client.query(`insert into unicornio_audit_events(actor_user_id,action,entity_type,entity_public_id,outcome)
    values ($1,$2,'USER',$3,'SUCCESS')`, [actor, action, id]);
}

async function checkProfessionalHandover(client, user) {
  if (user?.role !== 'PROFESSIONAL') return;
  const { rowCount } = await client.query(`select 1 from unicornio_questionnaire_campaigns c
    where (c.created_by_user_id=any($1::text[]) and c.status not in ('CLOSED','CANCELLED','DRAFT'))
    or exists (select 1 from unicornio_questionnaire_alerts a where a.campaign_id=c.id
      and coalesce(a.owner_professional_legacy_id,c.created_by_user_id)=any($1::text[])
      and a.status in ('OPEN','TRANSFERRED','ACKNOWLEDGED')) limit 1`, [[user.public_id, user.legacy_id]]);
  if (rowCount) throw new AppError('Cierra las campañas activas y transfiere los avisos pendientes antes de cambiar el acceso.', 409);
}

async function placement(client, user, input, role) {
  if (role === 'ADMIN') {
    if (input.schoolId || input.groupId) throw new AppError('La administración no se asigna a un centro.', 400);
    return { schoolId:null, groupId:null };
  }
  const { rows: centers } = await client.query(`select c.public_id from unicornio_center_assignments a
    join unicornio_centers c on c.id=a.center_id where a.user_id=$1 and a.active_from<=now()
    and (a.active_until is null or a.active_until>now()) order by a.is_primary desc,a.created_at`, [user?.id]);
  const { rows: groups } = await client.query(`select g.public_id from unicornio_group_assignments a
    join unicornio_groups g on g.id=a.group_id where a.user_id=$1 and a.active_from<=now()
    and (a.active_until is null or a.active_until>now()) order by a.is_primary desc,a.created_at`, [user?.id]);
  const previousCenter = centers[0]?.public_id || null;
  const previousGroup = groups[0]?.public_id || null;
  const schoolId = input.schoolId === undefined ? previousCenter : input.schoolId;
  const changeCenter = schoolId !== previousCenter;
  const groupId = input.groupId === undefined ? (changeCenter ? null : previousGroup) : input.groupId;
  const changeGroup = groupId !== previousGroup;
  if (user && !changeCenter && !changeGroup) return { schoolId, groupId };
  if (role === 'STUDENT' && previousCenter && (changeCenter || previousGroup)) {
    throw new AppError('Usa Traslados para cambiar el centro o grupo del alumno.', 409);
  }
  if (centers.length > 1 || groups.length > 1 || role === 'SCHOOL') {
    throw new AppError('Gestiona las asignaciones de esta cuenta desde su centro.', 409);
  }
  if (!schoolId) throw new AppError('El centro es obligatorio.', 400);
  const { rows: [center] } = await client.query(`select id from unicornio_centers
    where public_id::text=$1 and status='ACTIVE' for share`, [schoolId]);
  if (!center) throw new AppError('El centro asignado no es válido.', 404);
  const { rows: [group] } = await client.query(`select id from unicornio_groups
    where public_id::text=$1 and center_id=$2 and status='ACTIVE' for share`, [groupId, center.id]);
  if (groupId && !group) throw new AppError('El grupo no está disponible en este centro.', 404);
  await checkProfessionalHandover(client, user);
  return { schoolId, groupId, changeCenter, changeGroup, center: center.id, group:group?.id };
}

async function saveAdminUser(actor, id, input) {
  const role = input.role || (await database.query(
    'select role from unicornio_users where public_id::text=$1', [id],
  )).rows[0]?.role;
  if (role === 'FAMILY') return saveFamilyUser(id, input, actor);
  if (input.linkedStudentId || input.linkedStudentIds || input.familyRelationships || input.previousLinkedStudentIds) {
    throw new AppError('Solo las cuentas familiares admiten vínculos.', 400);
  }
  const password = input.password ? await hashPassword(input.password) : null;
  try {
    // Checking for pending alerts requires the same RLS scope as the questionnaire service.
    const transaction = role === 'PROFESSIONAL' ? database.questionnaireTransaction : database.transaction;
    return await transaction(async (client) => {
      await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
      const user = id ? await lockUser(client, id) : null;
      if (user && user.role !== role) throw new AppError('No se puede cambiar el perfil de una cuenta existente.', 409);
      const birthDate = role === 'STUDENT' ? (input.birthDate === undefined ? user?.birth_date : input.birthDate) : null;
      if (role === 'STUDENT' && !birthDate) throw new AppError('La fecha de nacimiento es obligatoria.', 400);
      const p = await placement(client, user, input, role);
      const revoke = Boolean(password || (input.email && input.email !== user?.email) || p.changeCenter || p.changeGroup);
      const values = [input.name, input.email, password, birthDate, input.ageRange === undefined ? user?.age_range : input.ageRange || null];
      const { rows:[saved] } = user
        ? await client.query(`update unicornio_users set name=coalesce($1,name),email=coalesce($2,email),
          password_hash=coalesce($3,password_hash),birth_date=$4,age_range=$5,updated_at=now(),
          session_version=session_version+case when $6 then 1 else 0 end where id=$7 returning id`,
        [...values,revoke,user.id])
        : await client.query(`insert into unicornio_users(name,email,password_hash,birth_date,age_range,role)
          values ($1,$2,$3,$4,$5,$6) returning id`, [...values,role]);
      if (p.changeGroup && user) await client.query(`update unicornio_group_assignments set active_until=clock_timestamp()
        where user_id=$1 and active_from<=now() and (active_until is null or active_until>now())`, [saved.id]);
      if (p.changeCenter && user) await client.query(`update unicornio_center_assignments set active_until=clock_timestamp()
        where user_id=$1 and active_from<=now() and (active_until is null or active_until>now())`, [saved.id]);
      if (p.changeCenter) await client.query(`insert into unicornio_center_assignments(user_id,center_id,role,is_primary)
        values ($1,$2,$3,true)`, [saved.id,p.center,role]);
      if (p.changeGroup && p.group) await client.query(`insert into unicornio_group_assignments(user_id,group_id,role,is_primary)
        values ($1,$2,$3,true)`, [saved.id,p.group,role]);
      const { rows:[result] } = await client.query(`select public_id as id,name,email,role,status='ACTIVE' as "isActive",
        birth_date::text as "birthDate",age_range as "ageRange" from unicornio_users where id=$1`, [saved.id]);
      await audit(client, actor, user ? 'USER_UPDATED' : 'USER_CREATED', result.id);
      return { ...result, schoolId:p.schoolId, groupId:p.groupId };
    });
  } catch (error) {
    if (error.code === '23505' && error.constraint === 'unicornio_users_email_unique') {
      throw new AppError('Ya existe un usuario con ese email.', 409);
    }
    if (error.code === '23505' && error.constraint === 'unicornio_one_active_emergency_admin') {
      throw new AppError('Ya existe una cuenta de administración de emergencia.', 409);
    }
    throw error;
  }
}

async function disableAdminUser(actor, id) {
  return database.questionnaireTransaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    const user = await lockUser(client, id);
    if (user.role === 'ADMIN' || user.id === actor) throw new AppError('No se puede desactivar la cuenta de administración.', 409);
    await checkProfessionalHandover(client, user);
    const { rows:[result] } = await client.query(`update unicornio_users set status='DISABLED',
      session_version=session_version+1,updated_at=now() where id=$1
      returning public_id as id,name,email,role,false as "isActive"`, [user.id]);
    await audit(client, actor, 'USER_DISABLED', id);
    return result;
  });
}

async function addActivationOptions(users) {
  const { rows } = await database.query(`select public_id from unicornio_users
    where status='ACTIVE' and role in ('STUDENT','FAMILY') and password_hash is null`);
  const pending = new Set(rows.map((u) => u.public_id));
  const active = new Set(users.filter((u) => u.role === 'STUDENT' && u.isActive).map((u) => u.id));
  return users.map((user) => ({
    ...user,
    canActivate: pending.has(user.id) && (user.role === 'STUDENT'
      ? Boolean(user.schoolId && user.groupId) : user.linkedStudentIds.some((id) => active.has(id))),
  }));
}

module.exports = { saveAdminUser, disableAdminUser, addActivationOptions };
