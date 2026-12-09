const id = '015-evaluation-design';

const sql = `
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
`;

module.exports = { id, sql };
