const id = '020-enrollment';
const sql = `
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
`;
module.exports = { id, sql };
