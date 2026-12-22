const { database } = require('../config/database');
const { AppError } = require('../utils/errors');
const { hashPassword } = require('../services/password.service');
const { editedFamilyStudentIds, familyLinksMatch } = require('../models/user.model');
const { editRelationships, storedRelationship } = require('../utils/family-relationships');

async function saveFamilyUser(publicId, input, actor) {
  if (input.schoolId || input.groupId || input.birthDate || (input.role && input.role !== 'FAMILY')) {
    throw new AppError('La cuenta familiar se vincula mediante sus hijos.', 400);
  }
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  try {
    return await database.transaction(async (client) => {
      // CSV enrollment and the family editor must see one another's committed links.
      await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
      const family = publicId
        ? (await client.query("select id,public_id,email from unicornio_users where public_id::text=$1 and role='FAMILY' and status='ACTIVE' for update", [publicId])).rows[0]
        : (await client.query(`insert into unicornio_users (email,name,password_hash,role)
            values ($1,$2,$3,'FAMILY') returning id,public_id`, [input.email,input.name,passwordHash])).rows[0];
      if (!family) throw new AppError('Cuenta familiar no encontrada.', 404);
      const { rows } = await client.query(`select s.public_id, l.relationship from unicornio_family_links l
        join unicornio_users s on s.id=l.student_user_id where family_user_id=$1
        and active_from<=now() and (active_until is null or active_until>now()) order by l.created_at,s.public_id`, [family.id]);
      const previous = [...new Set(rows.map((s) => s.public_id))];
      if (!familyLinksMatch(previous, input.previousLinkedStudentIds)) {
        throw new AppError('Los vínculos han cambiado. Actualiza la lista antes de guardar.', 409);
      }
      const selected = editedFamilyStudentIds(input, previous);
      const existing = rows.map((r) => ({studentId:r.public_id, relationship:storedRelationship(r.relationship)}));
      const familyRelationships = editRelationships(selected, existing, input.familyRelationships);
      if (!publicId && !selected.length) throw new AppError('Selecciona al menos un hijo para el alta.', 400);
      const added = selected.filter((id) => !previous.includes(id));
      const { rows: students } = await client.query(`select id from unicornio_users where public_id::text=any($1::text[])
        and role='STUDENT' and status='ACTIVE' for share`, [added]);
      if (students.length !== added.length) throw new AppError('Algún alumno ya no está disponible.', 404);
      await client.query(`update unicornio_family_links l set active_until=clock_timestamp()
        from unicornio_users s where s.id=l.student_user_id and l.family_user_id=$1
        and l.active_from<=now() and (l.active_until is null or l.active_until>now())
        and s.public_id::text=any($2::text[])`, [family.id, previous.filter((id) => !selected.includes(id))]);
      await client.query(`insert into unicornio_family_links(family_user_id,student_user_id)
        select $1,unnest($2::uuid[])`, [family.id,students.map((s) => s.id)]);
      for (const edit of input.familyRelationships || []) {
        await client.query(`update unicornio_family_links l set relationship=$3 from unicornio_users s
          where l.family_user_id=$1 and s.id=l.student_user_id and s.public_id=$2 and l.active_from<=now()
          and (l.active_until is null or l.active_until>now()) and l.relationship is distinct from $3`,
        [family.id,edit.studentId,edit.relationship]);
      }
      const { rows: [user] } = await client.query(`update unicornio_users set name=coalesce($2,name),
        email=coalesce($3,email),password_hash=coalesce($4,password_hash),
        session_version=session_version+case when $5 then 1 else 0 end,updated_at=now() where id=$1
        returning public_id as id,name,email,role,status='ACTIVE' as "isActive"`,
      [family.id,input.name,input.email,passwordHash,Boolean(publicId && (passwordHash || (input.email && input.email !== family.email)))]);
      if (actor) await client.query(`insert into unicornio_audit_events(actor_user_id,action,entity_type,entity_public_id,outcome)
        values ($1,$2,'USER',$3,'SUCCESS')`,[actor,publicId ? 'USER_UPDATED' : 'USER_CREATED',user.id]);
      return { ...user, linkedStudentId:selected[0] || null, linkedStudentIds:selected, familyRelationships };
    });
  } catch (error) {
    if (error.code === '23505' && error.constraint === 'unicornio_users_email_unique') {
      throw new AppError('Ya existe un usuario con ese email.', 409);
    }
    throw error;
  }
}

module.exports = { saveFamilyUser };
