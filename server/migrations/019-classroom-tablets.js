const id = '019-classroom-tablets';
const sql = `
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
`;
module.exports = { id, sql };
