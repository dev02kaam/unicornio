-- Proyecto Unicornio | Actualización PostgreSQL de 014 a 023
-- Ejecutar el archivo completo en la base y el esquema usados por la aplicación,
-- con su rol de migraciones (propietario de los objetos). Utilizar una copia de
-- seguridad recuperable y una ventana sin escrituras ni otro migrador en marcha.
-- En pgAdmin: abrir en la herramienta de consultas y ejecutar el script completo.
-- En psql, con la conexión del rol DDL ya seleccionada:
--   psql -X -v ON_ERROR_STOP=1 -f migracion-unicornio-015-023.sql
--
-- El lote comprueba las versiones 001–014 y omite las ya registradas entre
-- 015 y 023. Los cambios y su registro se confirman juntos. Si hay un error,
-- cancelar la transacción con ROLLBACK si sigue abierta, revisar el primer
-- error y volver a ejecutar el archivo después de resolverlo.
-- La consulta final debe devolver «9 de 9» en la base esperada.

BEGIN;
SET LOCAL client_encoding = 'UTF8';

DO $actualizar_unicornio$
DECLARE
  esquema name;
  faltantes text;
  version_actual text;
BEGIN
  SELECT n.nspname INTO esquema
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.oid = pg_catalog.to_regclass('unicornio_migrations') AND c.relkind = 'r';

  IF esquema IS NULL THEN
    RAISE EXCEPTION 'No se encuentra unicornio_migrations en esta conexión. Comprueba la base y el esquema de Unicornio.';
  END IF;
  PERFORM pg_catalog.set_config('search_path', format('%I, pg_temp', esquema), true);
  LOCK TABLE unicornio_migrations IN SHARE ROW EXCLUSIVE MODE;
  RAISE NOTICE 'Base de destino %, esquema %, rol %', current_database(), esquema, current_user;

  SELECT string_agg(requerida, ', ' ORDER BY requerida) INTO faltantes
  FROM unnest(ARRAY[
    '001-questionnaire-pilot',
    '002-questionnaire-alert-transfer',
    '003-questionnaire-idempotency-indexes',
    '004-relational-security-foundation',
    '005-alert-ownership',
    '006-sensitive-data-and-immutability',
    '007-rls-request-context',
    '008-persistent-abuse-controls',
    '009-emergency-admin',
    '010-questionnaire-catalog-and-multi-assignment',
    '011-questionnaire-version-targeting',
    '012-questionnaire-service-write-boundary',
    '013-questionnaire-result-upsert-policy',
    '014-questionnaire-answer-professional-read'
  ]) AS anteriores(requerida)
  WHERE NOT EXISTS (SELECT 1 FROM unicornio_migrations m WHERE m.id = requerida);

  IF faltantes IS NOT NULL THEN
    RAISE EXCEPTION 'Faltan migraciones anteriores a la 015 en esta base: %', faltantes;
  END IF;

  version_actual := '015-evaluation-design';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
  create table unicornio_question_audio (
    id text primary key,
    mime text not null,
    content bytea not null check (octet_length(content) between 1 and 4194304)
  );
  create table unicornio_bank_question_versions (
    id text not null,
    revision integer not null check (revision > 0),
    content jsonb not null,
    audio_id text references unicornio_question_audio(id),
    primary key (id, revision)
  );
  create table unicornio_evaluation_processes (
    id uuid primary key default gen_random_uuid(),
    owner_id text not null,
    title text not null,
    academic_year_id uuid not null references unicornio_academic_years(id),
    term smallint not null check (term between 1 and 3),
    items jsonb not null,
    revision integer not null default 1,
    published_id text unique references unicornio_questionnaire_versions(id),
    approved_by text,
    updated_at timestamptz not null default now()
  );
  create index unicornio_evaluation_owner_idx on unicornio_evaluation_processes(owner_id);
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '016-question-categories-and-stages';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
  create function unicornio_category_key(name text) returns text
    language sql immutable strict as $$
      select translate(lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))), 'áéíóúü', 'aeiouu')
    $$;
  create table unicornio_question_categories (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(name) between 1 and 120),
    name_key text generated always as (unicornio_category_key(name)) stored unique,
    archived boolean not null default false
  );
  alter table unicornio_bank_question_versions add column category_id uuid references unicornio_question_categories(id);

  update unicornio_bank_question_versions set content = content || jsonb_build_object(
    'category', case
      when content->>'kind' = 'GENERAL' and content->>'category' in
        ('Generales · Primaria · Contexto', 'Generales · Secundaria · Contexto') then 'Contexto'
      when content->>'kind' = 'GENERAL' and content->>'category' in
        ('Generales · Primaria · Hábitos', 'Generales · Secundaria · Hábitos') then 'Hábitos'
      else content->>'category' end,
    'stage', case
      when left(id,8) = 'GEN_PRI_' then 'PRIMARY'
      when left(id,8) = 'GEN_SEC_' then 'SECONDARY'
      when (content->>'ageMax')::int <= 12 then 'PRIMARY'
      when (content->>'ageMin')::int >= 13 then 'SECONDARY'
      else 'BOTH' end
  );
  insert into unicornio_question_categories(name)
    select min(content->>'category') from unicornio_bank_question_versions
    group by unicornio_category_key(content->>'category');
  update unicornio_bank_question_versions q set category_id = c.id
    from unicornio_question_categories c where c.name_key = unicornio_category_key(q.content->>'category');
  alter table unicornio_bank_question_versions alter column category_id set not null,
    add constraint unicornio_bank_question_stage check
      ((content->>'stage') is not null and content->>'stage' in ('PRIMARY','SECONDARY','BOTH'));
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '017-territory-and-student-transfers';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
  alter table unicornio_centers add column country text, add column region text, add column province text;

  create table unicornio_student_transfers (
    id uuid primary key,
    student_id text not null,
    actor_id text not null,
    origin_center text, origin_group text,
    destination_center text not null, destination_group text not null,
    origin_name text not null, destination_name text not null,
    effective_date date not null, recorded_at timestamptz not null default clock_timestamp()
  );
  create index unicornio_student_transfers_history on unicornio_student_transfers
    (student_id, effective_date desc, recorded_at desc);

  drop policy unicornio_consents_select_scope on unicornio_consents;
  create policy unicornio_consents_select_scope on unicornio_consents for select using (
    student_user_id = nullif(current_setting('app.user_id', true),'')::uuid
    or family_user_id = nullif(current_setting('app.user_id', true),'')::uuid
    or exists (select 1 from unicornio_center_assignments a
      where a.user_id = nullif(current_setting('app.user_id', true),'')::uuid
      and a.center_id = unicornio_consents.center_id and a.role='CENTER_MANAGER'
      and a.active_from <= now() and (a.active_until is null or a.active_until > now()))
    or exists (select 1 from unicornio_group_assignments a
      join unicornio_group_assignments s on s.group_id=a.group_id
      join unicornio_groups g on g.id=s.group_id and g.center_id=unicornio_consents.center_id
      where a.user_id=nullif(current_setting('app.user_id', true),'')::uuid
      and a.role in ('TEACHER','PROFESSIONAL') and s.role='STUDENT'
      and s.user_id=unicornio_consents.student_user_id
      and a.active_from <= now() and (a.active_until is null or a.active_until > now())
      and s.active_from <= now() and (s.active_until is null or s.active_until > now()))
  );
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '018-territory-consent-status';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
  create policy unicornio_consents_admin_roster on unicornio_consents for select using (
    exists (select 1 from unicornio_users actor
      where actor.id=nullif(current_setting('app.user_id',true),'')::uuid and actor.role='ADMIN' and actor.status='ACTIVE')
    and exists (select 1 from unicornio_groups g join unicornio_group_assignments a on a.group_id=g.id
      where g.public_id::text=current_setting('app.territory_group',true) and g.status='ACTIVE'
        and g.center_id=unicornio_consents.center_id and a.user_id=unicornio_consents.student_user_id
        and a.role='STUDENT' and a.active_from<=now() and (a.active_until is null or a.active_until>now()))
  );
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '019-classroom-tablets';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
  create table unicornio_tablet_pairings (
    device_id uuid primary key, code_hash text unique not null, expires_at timestamptz not null
  );
  create table unicornio_tablet_assignments (
    id uuid primary key, campaign_id text not null references unicornio_questionnaire_campaigns(id) on delete cascade,
    student_id text not null, tablet_number integer not null check (tablet_number between 1 and 9999),
    device_id uuid not null, professional_id text not null, assigned_at timestamptz not null default now(),
    ended_at timestamptz
  );
  create unique index unicornio_tablet_active_student on unicornio_tablet_assignments(campaign_id,student_id) where ended_at is null;
  create unique index unicornio_tablet_active_number on unicornio_tablet_assignments(campaign_id,tablet_number) where ended_at is null;
  create unique index unicornio_tablet_active_device on unicornio_tablet_assignments(device_id) where ended_at is null;
  create index unicornio_tablet_session_history on unicornio_tablet_assignments(campaign_id,assigned_at);
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '020-enrollment';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
  alter table unicornio_questionnaire_campaigns add column external_permissions boolean not null default false;
  alter table unicornio_questionnaire_campaigns alter column external_permissions set default true;
  create table unicornio_enrollment_references (
    reference text primary key, student_id text unique not null
  );
  create table unicornio_external_permissions (
    student_id text not null, center_id text not null, status text not null check (status in ('ACCEPTED','REVOKED')),
    evidence text not null, effective_date date not null, revision uuid not null, primary key(student_id,center_id)
  );
  create table unicornio_external_permission_history (
    revision uuid primary key, student_id text not null, center_id text not null, actor_id text not null,
    status text not null, effective_date date not null, evidence text not null, recorded_at timestamptz not null default now()
  );
  create view unicornio_evaluation_permissions as select coalesce(u.legacy_id,e.student_id) as student_id,
    coalesce(c.legacy_id,e.center_id) as center_id,e.status from unicornio_external_permissions e
    left join unicornio_users u on u.public_id::text=e.student_id
    left join unicornio_centers c on c.public_id::text=e.center_id;
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '021-external-permission-source';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
  alter table unicornio_external_permissions add column source text not null default 'Centro';
  alter table unicornio_external_permission_history add column source text not null default 'Centro';
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '022-professional-alert-reviews';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    -- La política de servicio de la 012 permite leer las alertas históricas para este relleno bajo RLS forzada.
    PERFORM set_config('app.questionnaire_service_write', 'on', true);
    EXECUTE $ddl$
create index unicornio_alerts_pending_owner on unicornio_questionnaire_alerts (owner_professional_legacy_id,campaign_id)
    where status in ('OPEN','TRANSFERRED');
  alter table unicornio_questionnaire_participants add column help_received_at timestamptz;
  update unicornio_questionnaire_participants p set help_received_at=coalesce(a.acknowledged_at,a.resolved_at)
    from unicornio_questionnaire_alerts a where a.participant_id=p.id and a.type='MANUAL_HELP'
    and coalesce(a.acknowledged_at,a.resolved_at) is not null;drop policy unicornio_answers_professional_scope on unicornio_questionnaire_answers;
    create policy unicornio_answers_professional_scope on unicornio_questionnaire_answers for select using (exists (
      select 1 from unicornio_questionnaire_attempts t
      join unicornio_questionnaire_participants p on p.id=t.participant_id
      join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
      join unicornio_groups g on g.id=c.group_uuid or c.group_id in (g.legacy_id,g.public_id::text)
      join unicornio_group_assignments m on m.group_id=g.id and m.role='PROFESSIONAL'
      join unicornio_users u on u.id=m.user_id and u.role='PROFESSIONAL' and u.status='ACTIVE'
      where t.id=unicornio_questionnaire_answers.attempt_id and g.status='ACTIVE' and m.active_from<=now() and (m.active_until is null or m.active_until>now())
      and (u.id=nullif(current_setting('app.user_id',true),'')::uuid or u.legacy_id=nullif(current_setting('app.legacy_user_id',true),''))
      and ((current_setting('app.quarterly_report_read',true)='on' and c.created_by_user_id in (u.legacy_id,u.public_id::text))
        or exists (select 1 from unicornio_questionnaire_alerts a where a.attempt_id=t.id and a.participant_id=p.id
          and a.campaign_id=c.id and a.status in ('OPEN','TRANSFERRED','ACKNOWLEDGED')
          and coalesce(a.owner_professional_legacy_id,c.created_by_user_id) in (u.legacy_id,u.public_id::text)))
    ));drop policy unicornio_results_professional_scope on unicornio_questionnaire_results;
    create policy unicornio_results_professional_scope on unicornio_questionnaire_results for select using (exists (
      select 1 from unicornio_questionnaire_attempts t
      join unicornio_questionnaire_participants p on p.id=t.participant_id
      join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
      join unicornio_groups g on g.id=c.group_uuid or c.group_id in (g.legacy_id,g.public_id::text)
      join unicornio_group_assignments m on m.group_id=g.id and m.role='PROFESSIONAL'
      join unicornio_users u on u.id=m.user_id and u.role='PROFESSIONAL' and u.status='ACTIVE'
      where t.id=unicornio_questionnaire_results.attempt_id and g.status='ACTIVE' and m.active_from<=now() and (m.active_until is null or m.active_until>now())
      and (u.id=nullif(current_setting('app.user_id',true),'')::uuid or u.legacy_id=nullif(current_setting('app.legacy_user_id',true),''))
      and ((current_setting('app.quarterly_report_read',true)='on' and c.created_by_user_id in (u.legacy_id,u.public_id::text))
        or exists (select 1 from unicornio_questionnaire_alerts a where a.attempt_id=t.id and a.participant_id=p.id
          and a.campaign_id=c.id and a.status in ('OPEN','TRANSFERRED','ACKNOWLEDGED')
          and coalesce(a.owner_professional_legacy_id,c.created_by_user_id) in (u.legacy_id,u.public_id::text)))
    ));
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

  version_actual := '023-family-access';
  IF NOT EXISTS (SELECT 1 FROM unicornio_migrations WHERE id = version_actual) THEN
    RAISE NOTICE 'Aplicando %', version_actual;
    EXECUTE $ddl$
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
$ddl$;
    INSERT INTO unicornio_migrations (id) VALUES (version_actual);
  END IF;

END;
$actualizar_unicornio$;
COMMIT;

SELECT current_database() AS base_de_datos, count(*)::text || ' de 9' AS versiones_registradas
FROM unicornio_migrations
WHERE id IN (
  '015-evaluation-design',
  '016-question-categories-and-stages',
  '017-territory-and-student-transfers',
  '018-territory-consent-status',
  '019-classroom-tablets',
  '020-enrollment',
  '021-external-permission-source',
  '022-professional-alert-reviews',
  '023-family-access'
);

-- Después del COMMIT, comprobar los permisos del rol de aplicación sobre los
-- objetos nuevos. Si el despliegue no los hereda por defecto, el DBA puede
-- adaptar estas sentencias al rol real y ejecutarlas en el esquema de Unicornio.
-- GRANT SELECT, INSERT ON unicornio_question_audio, unicornio_bank_question_versions,
--   unicornio_student_transfers, unicornio_enrollment_references,
--   unicornio_external_permission_history TO rol_aplicacion;
-- GRANT SELECT, INSERT, UPDATE ON unicornio_question_categories, unicornio_evaluation_processes,
--   unicornio_tablet_assignments, unicornio_external_permissions TO rol_aplicacion;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON unicornio_tablet_pairings TO rol_aplicacion;
-- GRANT SELECT ON unicornio_evaluation_permissions TO rol_aplicacion;
-- GRANT EXECUTE ON FUNCTION unicornio_category_key(text) TO rol_aplicacion;
-- Reiniciar Unicornio y verificar que GET /readyz devuelve HTTP 200.
