const { database } = require('../config/database');

// Validate the same scope both when issuing the link and when redeeming it.
// A transfer, an unlinked guardian or a password set in the meantime invalidates activation.
async function resolveTarget(client, data) {
  const { rows:[target] } = await client.query(`
    select actor.id as actor_id, actor.role as actor_role, c.id as center_id,
      g.id as group_id, s.id as student_id, lower(s.email) as student_email,
      s.password_hash is null as student_pending, existing.id as email_owner
    from unicornio_users actor
    left join unicornio_centers c on (c.id::text=$2 or c.public_id::text=$2) and c.status='ACTIVE'
    left join unicornio_groups g on (g.id::text=$3 or g.public_id::text=$3)
      and g.center_id=c.id and g.status='ACTIVE'
    left join unicornio_users s on (s.id::text=$4 or s.public_id::text=$4)
      and s.role='STUDENT' and s.status='ACTIVE'
    left join unicornio_users existing on lower(existing.email)=$5
    where actor.id=$1 and actor.status='ACTIVE' and actor.role in ('ADMIN','SCHOOL')`,
  [data.invitedByUserId, data.centerId, data.groupId, data.studentUserId, data.email]);
  if (!target || (data.studentUserId && !target.student_id)) return null;

  if (data.role === 'STUDENT') {
    if (!target.group_id || (target.email_owner && target.email_owner !== target.student_id)) return null;
    if (target.student_id) {
      if (!target.student_pending || (target.student_email !== data.email
        && !target.student_email.endsWith('@alumnado.invalid'))) return null;
      const membership = await client.query(`select 1 from unicornio_group_assignments ga
        join unicornio_center_assignments ca on ca.user_id=ga.user_id
        where ga.user_id=$1 and ga.group_id=$2 and ca.center_id=$3 and ga.role='STUDENT' and ca.role='STUDENT'
        and ga.active_from<=now() and (ga.active_until is null or ga.active_until>now())
        and ca.active_from<=now() and (ca.active_until is null or ca.active_until>now())`,
      [target.student_id, target.group_id, target.center_id]);
      if (!membership.rowCount) return null;
    }
    target.activation_id = target.student_id;
  } else {
    if (!target.student_id) return null;
    if (target.email_owner) {
      // A family account may span more than one school.
      if (target.actor_role !== 'ADMIN') return null;
      const linked = await client.query(`select 1 from unicornio_family_links l
        join unicornio_users f on f.id=l.family_user_id
        where f.id=$1 and f.role='FAMILY' and f.status='ACTIVE' and f.password_hash is null
          and l.student_user_id=$2 and l.active_from<=now() and (l.active_until is null or l.active_until>now())`,
      [target.email_owner, target.student_id]);
      if (!linked.rowCount) return null;
    }
    target.activation_id = target.email_owner;
  }

  if (target.actor_role === 'SCHOOL') {
    const allowed = await client.query(`select 1 from unicornio_center_assignments a
      join unicornio_centers c on c.id=a.center_id and c.status='ACTIVE'
      where a.user_id=$1 and a.role='CENTER_MANAGER'
        and a.active_from<=now() and (a.active_until is null or a.active_until>now())
        and (c.id=$2 or ($2 is null and exists (
          select 1 from unicornio_group_assignments ga join unicornio_groups g on g.id=ga.group_id
          where ga.user_id=$3 and ga.role='STUDENT' and g.center_id=c.id and g.status='ACTIVE'
            and ga.active_from<=now() and (ga.active_until is null or ga.active_until>now()))))`,
    [target.actor_id, data.role === 'STUDENT' ? target.center_id : null, target.student_id]);
    if (!allowed.rowCount) return null;
  }
  return target;
}

async function createInvitation(data) {
  return database.transaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    const target = await resolveTarget(client, data);
    if (!target) return null;

    const result = await client.query(
      `insert into unicornio_invitations (
         token_hash, email, role, center_id, group_id, student_user_id,
         invited_by_user_id, expires_at, activation_user_id
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning id, expires_at`,
      [
        data.tokenHash,
        data.email,
        data.role,
        target.center_id || null,
        target.group_id || null,
        target.student_id || null,
        target.actor_id,
        data.expiresAt,
        target.activation_id,
      ],
    );
    return result.rows[0];
  });
}

async function consumeInvitation(data) {
  return database.transaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    const invitationResult = await client.query(
      `select * from unicornio_invitations
       where token_hash = $1
         and used_at is null
         and revoked_at is null
         and expires_at > greatest($2,clock_timestamp())
       for update`,
      [data.tokenHash, data.now],
    );
    const invitation = invitationResult.rows[0];
    if (!invitation || (data.activationOnly && !invitation.activation_user_id)) return null;

    const target = await resolveTarget(client, {
      invitedByUserId:invitation.invited_by_user_id, role:invitation.role, email:invitation.email,
      centerId:invitation.center_id, groupId:invitation.group_id, studentUserId:invitation.student_user_id,
    });
    if (!target || target.activation_id !== invitation.activation_user_id) return null;
    const userResult = target.activation_id
      ? await client.query(`update unicornio_users set email=$2,password_hash=$3,
          session_version=session_version+1,updated_at=now()
          where id=$1 and password_hash is null and status='ACTIVE'
          returning id, public_id, email, name, role, status`,
        [target.activation_id, invitation.email, data.passwordHash])
      : await client.query(`insert into unicornio_users (email, name, password_hash, role, status)
          values ($1, $2, $3, $4, 'ACTIVE') on conflict do nothing
          returning id, public_id, email, name, role, status`,
        [invitation.email, data.name, data.passwordHash, invitation.role]);
    const user = userResult.rows[0];
    if (!user) return null;

    if (!target.activation_id && invitation.role === 'STUDENT') {
      if (invitation.center_id) {
        await client.query(
          `insert into unicornio_center_assignments (user_id, center_id, role, is_primary)
           values ($1, $2, 'STUDENT', true)`,
          [user.id, invitation.center_id],
        );
      }
      if (invitation.group_id) {
        await client.query(
          `insert into unicornio_group_assignments (user_id, group_id, role, is_primary)
           values ($1, $2, 'STUDENT', true)`,
          [user.id, invitation.group_id],
        );
      }
    } else if (!target.activation_id && invitation.role === 'FAMILY') {
      await client.query(
        `insert into unicornio_family_links (family_user_id, student_user_id)
         values ($1, $2)`,
        [user.id, invitation.student_user_id],
      );
    }

    await client.query(
      `update unicornio_invitations
       set used_at = $2, used_by_user_id = $3
       where id = $1`,
      [invitation.id, data.now, user.id],
    );
    await client.query(
      `insert into unicornio_audit_events (
         actor_user_id, action, entity_type, entity_public_id, outcome, metadata
       ) values ($1, 'INVITATION_ACCEPTED', 'USER', $2, 'SUCCESS', $3::jsonb)`,
      [user.id, user.public_id, JSON.stringify({ invitationId: invitation.id, role: user.role })],
    );

    return {
      id: user.public_id,
      email: user.email,
      name: user.name,
      role: user.role,
      isActive: user.status === 'ACTIVE',
    };
  });
}

module.exports = { createInvitation, consumeInvitation };
