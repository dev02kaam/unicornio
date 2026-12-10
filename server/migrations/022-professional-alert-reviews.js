const id = '022-professional-alert-reviews';

function reviewPolicy(table, policy) {
  return `drop policy ${policy} on ${table};
    create policy ${policy} on ${table} for select using (exists (
      select 1 from unicornio_questionnaire_attempts t
      join unicornio_questionnaire_participants p on p.id=t.participant_id
      join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
      join unicornio_groups g on g.id=c.group_uuid or c.group_id in (g.legacy_id,g.public_id::text)
      join unicornio_group_assignments m on m.group_id=g.id and m.role='PROFESSIONAL'
      join unicornio_users u on u.id=m.user_id and u.role='PROFESSIONAL' and u.status='ACTIVE'
      where t.id=${table}.attempt_id and g.status='ACTIVE' and m.active_from<=now() and (m.active_until is null or m.active_until>now())
      and (u.id=nullif(current_setting('app.user_id',true),'')::uuid or u.legacy_id=nullif(current_setting('app.legacy_user_id',true),''))
      and ((current_setting('app.quarterly_report_read',true)='on' and c.created_by_user_id in (u.legacy_id,u.public_id::text))
        or exists (select 1 from unicornio_questionnaire_alerts a where a.attempt_id=t.id and a.participant_id=p.id
          and a.campaign_id=c.id and a.status in ('OPEN','TRANSFERRED','ACKNOWLEDGED')
          and coalesce(a.owner_professional_legacy_id,c.created_by_user_id) in (u.legacy_id,u.public_id::text)))
    ));`;
}

const sql = `create index unicornio_alerts_pending_owner on unicornio_questionnaire_alerts (owner_professional_legacy_id,campaign_id)
    where status in ('OPEN','TRANSFERRED');
  alter table unicornio_questionnaire_participants add column help_received_at timestamptz;
  update unicornio_questionnaire_participants p set help_received_at=coalesce(a.acknowledged_at,a.resolved_at)
    from unicornio_questionnaire_alerts a where a.participant_id=p.id and a.type='MANUAL_HELP'
    and coalesce(a.acknowledged_at,a.resolved_at) is not null;`
  + reviewPolicy('unicornio_questionnaire_answers','unicornio_answers_professional_scope')
  + reviewPolicy('unicornio_questionnaire_results','unicornio_results_professional_scope');
module.exports = { id, sql };
