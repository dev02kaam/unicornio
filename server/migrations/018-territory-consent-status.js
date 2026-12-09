const id = '018-territory-consent-status';
const sql = `
  create policy unicornio_consents_admin_roster on unicornio_consents for select using (
    exists (select 1 from unicornio_users actor
      where actor.id=nullif(current_setting('app.user_id',true),'')::uuid and actor.role='ADMIN' and actor.status='ACTIVE')
    and exists (select 1 from unicornio_groups g join unicornio_group_assignments a on a.group_id=g.id
      where g.public_id::text=current_setting('app.territory_group',true) and g.status='ACTIVE'
        and g.center_id=unicornio_consents.center_id and a.user_id=unicornio_consents.student_user_id
        and a.role='STUDENT' and a.active_from<=now() and (a.active_until is null or a.active_until>now()))
  );
`;
module.exports = { id, sql };
