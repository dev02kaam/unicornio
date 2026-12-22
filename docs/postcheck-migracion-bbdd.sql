-- Proyecto Unicornio: validacion posterior de PostgreSQL.
-- La salida contiene metadatos y contadores, no filas ni datos personales.

select id, applied_at
from unicornio_migrations
order by id;

with expected(id) as (
  values
    ('001-questionnaire-pilot'),
    ('002-questionnaire-alert-transfer'),
    ('003-questionnaire-idempotency-indexes'),
    ('004-relational-security-foundation'),
    ('005-alert-ownership'),
    ('006-sensitive-data-and-immutability'),
    ('007-rls-request-context'),
    ('008-persistent-abuse-controls'),
    ('009-emergency-admin'),
    ('010-questionnaire-catalog-and-multi-assignment'),
    ('011-questionnaire-version-targeting'),
    ('012-questionnaire-service-write-boundary'),
    ('013-questionnaire-result-upsert-policy'),
    ('014-questionnaire-answer-professional-read'),
    ('015-evaluation-design'),
    ('016-question-categories-and-stages'),
    ('017-territory-and-student-transfers'),
    ('018-territory-consent-status'),
    ('019-classroom-tablets'),
    ('020-enrollment'),
    ('021-external-permission-source'),
    ('022-professional-alert-reviews'),
    ('023-family-access'),
    ('024-invitation-activation')
)
select expected.id as missing_migration, applied.id as unknown_migration
from expected
full join unicornio_migrations applied on applied.id = expected.id
where applied.id is null or expected.id is null
order by coalesce(expected.id, applied.id);

-- Ambas consultas de diferencias deben devolver cero filas.
-- Consultar el catálogo permite diagnosticar también una instalación parcial.
with required(name) as (
  values
    ('unicornio_questionnaire_campaign_families'),
    ('unicornio_questionnaire_campaign_versions'),
    ('unicornio_question_audio'),
    ('unicornio_bank_question_versions'),
    ('unicornio_evaluation_processes'),
    ('unicornio_question_categories'),
    ('unicornio_student_transfers'),
    ('unicornio_tablet_pairings'),
    ('unicornio_tablet_assignments'),
    ('unicornio_enrollment_references'),
    ('unicornio_external_permissions'),
    ('unicornio_external_permission_history'),
    ('unicornio_evaluation_permissions'),
    ('unicornio_alerts_pending_owner')
)
select name as missing_object
from required
where to_regclass(format('%I.%I', current_schema(), name)) is null
union all
select t || '.' || col
from (values
  ('unicornio_external_permissions', 'source'),
  ('unicornio_external_permission_history', 'source'),
  ('unicornio_questionnaire_campaigns', 'external_permissions'),
  ('unicornio_questionnaire_participants', 'help_received_at'),
  ('unicornio_notifications', 'family_student_id'),
  ('unicornio_invitations', 'activation_user_id')
) as required_columns(t, col)
where not exists (
  select 1 from information_schema.columns
  where table_schema = current_schema() and table_name = t and column_name = col
)
union all
select t || '.' || pol
from (values
  ('unicornio_consents', 'unicornio_consents_active_guardian'),
  ('unicornio_notifications', 'unicornio_family_notice_read')
) as required_policies(t, pol)
where not exists (
  select 1 from pg_policies
  where schemaname = current_schema() and tablename = t and policyname = pol
)
order by missing_object;

select extname, extversion
from pg_extension
where extname = 'pgcrypto';

select c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = current_schema()
  and c.relname in (
    'unicornio_consents',
    'unicornio_questionnaire_answers',
    'unicornio_questionnaire_results',
    'unicornio_questionnaire_alerts',
    'unicornio_notifications'
  )
order by c.relname;

select schemaname, tablename, policyname, cmd
from pg_policies
where schemaname = current_schema()
  and tablename in (
    'unicornio_consents',
    'unicornio_questionnaire_answers',
    'unicornio_questionnaire_results',
    'unicornio_questionnaire_alerts',
    'unicornio_notifications'
  )
order by tablename, policyname;

select indexname
from pg_indexes
where schemaname = current_schema()
  and indexname in (
    'idx_ucr_unique_alert_type_attempt',
    'idx_ucr_unique_alert_notification',
    'unicornio_one_active_emergency_admin'
  )
order by indexname;

-- Un recuento filtrado por RLS puede ocultar datos pendientes. NULL indica
-- que el rol actual no puede certificar un recuento global.
select
  case when not row_security_active('unicornio_questionnaire_results') then
    (select count(*) from unicornio_questionnaire_results
     where needs_sensitive_reencryption or total_score is not null or band_key is not null)
  end as results_pending_sensitive_reencryption,
  case when not row_security_active('unicornio_questionnaire_alerts') then
    (select count(*) from unicornio_questionnaire_alerts
     where needs_sensitive_reencryption or resolution_note is not null or transfer_note is not null)
  end as alerts_pending_sensitive_reencryption;

select count(*) as active_emergency_admins
from unicornio_users
where role = 'ADMIN' and status = 'ACTIVE';

select has_table_privilege(current_user, 'unicornio_audit_events', 'UPDATE')
         as ddl_role_can_update_audit,
       has_table_privilege(current_user, 'unicornio_audit_events', 'DELETE')
         as ddl_role_can_delete_audit;

-- Repetir las comprobaciones de privilegios con el rol real de aplicacion.
-- El rol de aplicacion debe ser NOBYPASSRLS, sin DDL y sin UPDATE/DELETE
-- sobre unicornio_audit_events. Los grants se administran fuera de estas migraciones.
