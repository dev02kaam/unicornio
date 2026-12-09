const id = '016-question-categories-and-stages';

const sql = `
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
`;

module.exports = { id, sql };
