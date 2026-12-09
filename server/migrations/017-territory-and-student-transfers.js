const id = '017-territory-and-student-transfers';

const sql = `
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
`;

module.exports = { id, sql };
