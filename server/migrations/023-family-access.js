const id = '023-family-access';

const sql = `
  create policy unicornio_consents_active_guardian on unicornio_consents as restrictive for all
  using (
    not exists (select 1 from unicornio_users u
      where u.id=nullif(current_setting('app.user_id',true),'')::uuid and u.role='FAMILY')
    or exists (select 1 from unicornio_family_links f
      where f.family_user_id=nullif(current_setting('app.user_id',true),'')::uuid
        and f.family_user_id=unicornio_consents.family_user_id and f.student_user_id=unicornio_consents.student_user_id
        and f.active_from<=now() and (f.active_until is null or f.active_until>now()))
  );
  alter table unicornio_notifications add column family_student_id text;
  select set_config('app.questionnaire_service_write','on',true);
  update unicornio_notifications n set family_student_id=p.student_id
    from unicornio_questionnaire_alerts a join unicornio_questionnaire_participants p on p.id=a.participant_id
    where n.alert_id=a.id and n.kind='FAMILY_HELP_NOTICE';
  create policy unicornio_family_notice_read on unicornio_notifications as restrictive for select
    using (kind <> 'FAMILY_HELP_NOTICE' or current_setting('app.questionnaire_service_write',true)='on'
      or exists (select 1 from unicornio_family_links f
        join unicornio_users u on u.id=f.family_user_id and u.role='FAMILY' and u.status='ACTIVE'
        join unicornio_users s on s.id=f.student_user_id and s.role='STUDENT' and s.status='ACTIVE'
        where (u.id=nullif(current_setting('app.user_id',true),'')::uuid
            or u.legacy_id=nullif(current_setting('app.legacy_user_id',true),''))
          and coalesce(s.legacy_id,s.public_id::text)=unicornio_notifications.family_student_id
          and f.active_from<=now() and (f.active_until is null or f.active_until>now())));
`;

module.exports = { id, sql };
