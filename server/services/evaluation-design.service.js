const { createHash, randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { database } = require('../config/database');
const { env } = require('../config/env');
const { AppError } = require('../utils/errors');
const { questionnaireVersions, getQuestionnaireFamily } = require('../data/questionnaires/catalog');
const { matchesSentinelRule } = require('./questionnaire-scoring.service');
const { loadGeneralBankRows } = require('../data/questionnaires/general');
const { loadSpecificAudio, specificAudio, conditionalRows, specificAudioSource, specificCode } = require('../data/questionnaires/specific');
const { getUserGroupAssignments } = require('../utils/organization.helpers');

const temporalPrefix = 'Durante los dos últimos meses';
const conflict = () => new AppError('La versión ha cambiado. Recarga antes de guardar.', 409);

function stageFromAges(min, max) {
  if (max <= 12) return 'PRIMARY';
  return min >= 13 ? 'SECONDARY' : 'BOTH';
}

function checkProcessItems(questions) {
  if (questions.some((q) => q.kind === 'CONDITIONAL')) {
    throw new AppError('Las preguntas condicionales solo están disponibles para consulta.', 400);
  }
  const stages = new Set(questions.map((q) => q.stage));
  if (stages.has('PRIMARY') && stages.has('SECONDARY')) {
    throw new AppError('El proceso mezcla Primaria y Secundaria. Retira las preguntas de una de las dos etapas.', 400);
  }
}

function catalogBankRows() {
  return questionnaireVersions.flatMap((definition) => definition.questions.flatMap((question) => {
    const id = definition.id + '-q' + question.number;
    const rules = definition.scoringRules;
    const reverse = rules.reverseQuestionNumbers?.includes(question.number);
    const content = {
      category: getQuestionnaireFamily(definition.familyKey).shortLabel,
      stage: stageFromAges(definition.ageMin, definition.ageMax),
      ageMin: definition.ageMin,
      ageMax: definition.ageMax,
      text: question.text,
      options: definition.responseScale.map((option) => {
        const alerts = rules.sentinelRules.filter((rule) => rule.questionNumbers.includes(question.number)
          && matchesSentinelRule(rule, option.points));
        return { ...option, points: reverse ? 3 - option.points : option.points,
          alert: alerts.some((rule) => rule.severity === 'RED') ? 'RED' : alerts[0]?.severity || null };
      }),
    };
    const stem = question.text.replace(/^(?:Últimamente|Ahora mismo)\s+/iu, '');
    const text = temporalPrefix + ', ' + stem[0].toLocaleLowerCase('es') + stem.slice(1);
    const adapted = { ...content, text };
    const { code, voices } = specificAudio(definition.id, question);
    // Keep present-time safety recordings out of the two-month adaptation.
    const audioPreviewOnly = /^(?:Ahora mismo|En este momento)\s/iu.test(question.text);
    const recorded = { ...adapted, code, voices, audioPreviewOnly };
    const rows = [
      { id, revision: 1, content },
      { id, revision: 2, content: adapted },
      { id, revision: 3, audioId: Object.values(voices)[0], content: recorded },
    ];
    // Keep references to the original three revisions stable for existing processes.
    if (question.text.startsWith('En este momento ')) {
      rows.push({ ...rows[2], revision: 4, content: { ...recorded, text: text.replace(', en este momento ', ', ') } });
    }
    return rows;
  }));
}

async function initializeQuestionBank() {
  await database.transaction(async (client) => {
    await loadSpecificAudio(client);
    const catalog = [...catalogBankRows(), ...conditionalRows, ...await loadGeneralBankRows(client)];
    const revisions = new Map();
    for (const q of catalog) revisions.set(q.id, Math.max(revisions.get(q.id) || 0, q.revision));
    const missing = await client.query(`select wanted.id, v.revision, prior.content as previous, prior.audio_id
      from unnest($1::text[], $2::int[]) wanted(id, latest)
      cross join lateral generate_series(1, wanted.latest) v(revision)
      left join unicornio_bank_question_versions prior on v.revision=4 and prior.id=wanted.id and prior.revision=3
      where not exists (select 1 from unicornio_bank_question_versions installed
        where installed.id=wanted.id and installed.revision=v.revision)`, [[...revisions.keys()], [...revisions.values()]]);
    if (!missing.rowCount) return;
    // A professional may already have used v3. Never supersede that edit with the v4 correction.
    const byRevision = new Map(catalog.map((q) => [q.id + ':' + q.revision, q]));
    const rows = [];
    for (const row of missing.rows) {
      if (row.previous) {
        const original = byRevision.get(row.id + ':3');
        if (row.audio_id !== original.audioId || !isDeepStrictEqual(row.previous, original.content)) continue;
      }
      rows.push(byRevision.get(row.id + ':' + row.revision));
    }
    if (!rows.length) return;
    const names = [...new Set(rows.map((q) => q.content.category))];
    await client.query(`insert into unicornio_question_categories (name) select unnest($1::text[])
      on conflict (name_key) do nothing`, [names]);
    await client.query(`insert into unicornio_bank_question_versions (id, revision, content, audio_id, category_id)
      select q.id, q.revision, q.content, q."audioId", c.id from jsonb_to_recordset($1::jsonb)
        as q(id text, revision integer, content jsonb, "audioId" text)
      join unicornio_question_categories c on c.name_key = unicornio_category_key(q.content->>'category')
      on conflict do nothing`, [JSON.stringify(rows)]);
  });
}

function bankQuestion(row) {
  return { ...row.content, code: specificCode(row.id), category: row.category_name ?? row.content.category, categoryId: row.category_id,
    id: row.id, revision: row.revision, audioId: row.audio_id };
}

const categoryColumns = 'id, name, archived';

async function createCategory(name) {
  const result = await database.query(`insert into unicornio_question_categories(name) values ($1)
    on conflict (name_key) do nothing returning ` + categoryColumns, [name.replace(/\s+/gu, ' ')]);
  if (!result.rowCount) throw new AppError('Ya existe una categoría con ese nombre. Puedes buscarla en Gestionar categorías.', 409);
  return result.rows[0];
}

async function setCategoryArchived(id, archived) {
  const result = await database.query('update unicornio_question_categories set archived=$2 where id=$1 returning '
    + categoryColumns, [id, archived]);
  if (!result.rowCount) throw new AppError('Categoría desconocida.', 404);
  return result.rows[0];
}

function processSelect(publicIds = false) {
  const yearKey = publicIds ? 'y.public_id::text' : 'coalesce(y.legacy_id,y.public_id::text)';
  return `select p.*, ${yearKey} as year_key, y.name as year_label
    from unicornio_evaluation_processes p join unicornio_academic_years y on y.id = p.academic_year_id`;
}

const visibleProcesses = ' where p.owner_id=$1 or p.published_id is not null order by p.updated_at desc';

function processView(row, actor) {
  return { id: row.id, title: row.title, academicYearId: row.year_key, yearLabel: row.year_label,
    term: row.term, items: row.items, revision: row.revision, published: Boolean(row.published_id),
    editable: row.owner_id === actor && !row.published_id };
}

async function questionHistory(id) {
  const { rows } = await database.query(`select q.*, c.name as category_name from unicornio_bank_question_versions q
    join unicornio_question_categories c on c.id=q.category_id where q.id=$1 order by q.revision desc`, [id]);
  if (!rows.length) throw new AppError('Pregunta no encontrada.', 404);
  return rows.map(bankQuestion);
}

async function compactWorkspace(actor, includeProcesses) {
  return database.transaction(async (client) => {
    let processes = [];
    let years = [];
    if (includeProcesses) {
      const production = env.appProfile === 'production';
      const owner = production
        ? (await client.query('select coalesce(legacy_id,public_id::text) as id from unicornio_users where public_id=$1', [actor])).rows[0].id
        : actor;
      const yearKey = production ? 'public_id::text' : 'coalesce(legacy_id, public_id::text)';
      years = (await client.query('select ' + yearKey + ' as id, name as label from unicornio_academic_years order by starts_on desc')).rows;
      const result = await client.query(processSelect(production) + visibleProcesses, [owner]);
      processes = result.rows.map((row) => processView(row, owner));
    }
    // Only summaries of the latest and explicitly pinned versions are needed for the lists.
    const pinned = processes.flatMap((p) => p.items);
    const { rows } = await client.query(`with wanted as (
        select id, max(revision) as revision from unicornio_bank_question_versions group by id
        union select id, revision from jsonb_to_recordset($1::jsonb) as pin(id text, revision int)
      )
      select q.id, q.revision, q.category_id as "categoryId",
        q.content->>'text' as text, q.content->>'stage' as stage, q.content->>'kind' as kind,
        (q.content->>'ageMin')::int as "ageMin", (q.content->>'ageMax')::int as "ageMax",
        (q.content->>'audioPreviewOnly')::boolean as "audioPreviewOnly",
        q.audio_id is not null as "hasAudio",
        (select count(*)::int from jsonb_object_keys(q.content->'voices')) as "voiceCount"
      from wanted w join unicornio_bank_question_versions q using (id, revision)
      order by q.id, q.revision desc`, [JSON.stringify(pinned)]);
    const categories = (await client.query('select ' + categoryColumns + ' from unicornio_question_categories order by name_key')).rows;
    const questions = rows.map(({ kind, audioPreviewOnly, hasAudio, ...row }) => ({
      ...row, code: specificCode(row.id), kind: kind || undefined,
      audioPreviewOnly: audioPreviewOnly || undefined, hasAudio: (!row.voiceCount && hasAudio) || undefined,
    }));
    return { questions, processes, years, categories };
  });
}

async function workspace(actor, view) {
  if (view) return compactWorkspace(actor, view === 'processes');
  const [bank, processes, years, categories] = await Promise.all([
    database.query(`select q.*, c.name as category_name from unicornio_bank_question_versions q
      join unicornio_question_categories c on c.id=q.category_id order by q.id, q.revision desc`),
    database.query(processSelect() + visibleProcesses, [actor]),
    database.query('select coalesce(legacy_id, public_id::text) as id, name as label from unicornio_academic_years order by starts_on desc'),
    database.query('select ' + categoryColumns + ' from unicornio_question_categories order by name_key'),
  ]);
  return { questions: bank.rows.map(bankQuestion), processes: processes.rows.map((row) => processView(row, actor)),
    years: years.rows, categories: categories.rows };
}

function decodeAudio(base64) {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > 4 * 1024 * 1024 || bytes.length < 12 || bytes.toString('base64') !== base64) {
    throw new AppError('El audio debe ser un MP3 o WAV válido de hasta 4 MB.', 400);
  }
  const startsWith = (signature, offset = 0) => bytes.toString('ascii', offset, offset + signature.length) === signature;
  const wav = startsWith('RIFF') && startsWith('WAVE', 8);
  const mp3 = startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 0xe6) === 0xe2);
  if (!wav && !mp3) throw new AppError('El formato de audio debe ser MP3 o WAV.', 400);
  return { bytes, mime: wav ? 'audio/wav' : 'audio/mpeg', id: createHash('sha256').update(bytes).digest('hex') };
}

async function saveQuestion(id, data) {
  const { revision, audio, categoryId, ...content } = data;
  if (Boolean(id) !== Boolean(revision)) throw conflict();
  return database.transaction(async (client) => {
    let audioId = null;
    let previous;
    if (id) {
      const current = (await client.query(`select revision, audio_id, content, category_id from unicornio_bank_question_versions
        where id = $1 order by revision desc limit 1`, [id])).rows[0];
      if (!current || current.revision !== revision) throw conflict();
      if (current.content.kind === 'CONDITIONAL') throw new AppError('Pregunta condicional de solo lectura.', 400);
      previous = current;
      if (specificCode(id)) content.code = specificCode(id);
      if (current.content.kind === 'GENERAL') content.kind = 'GENERAL';
      if (audio === 'keep') {
        if ((content.kind === 'GENERAL' || current.content.voices) && current.audio_id && current.content.text !== content.text) {
          throw new AppError('Al cambiar el enunciado, sustituye o retira la grabación de la versión anterior.', 400);
        }
        if (current.content.voices && content.stage && content.stage !== current.content.stage) {
          throw new AppError('Al cambiar la etapa, sustituye o retira las voces de la etapa anterior.', 400);
        }
        audioId = current.audio_id;
        if (current.content.voices) content.voices = current.content.voices;
        if (current.content.audioPreviewOnly) content.audioPreviewOnly = true;
      }
    }
    // Older clients submit a category name and have no explicit stage field.
    if (!categoryId && !content.stage) {
      await client.query('insert into unicornio_question_categories(name) values ($1) on conflict (name_key) do nothing', [content.category]);
    }
    const category = (await client.query('select ' + categoryColumns + ' from unicornio_question_categories where '
      + (categoryId ? 'id=$1' : 'name_key=unicornio_category_key($1)') + ' for share', [categoryId || content.category])).rows[0];
    if (!category || (category.archived && category.id !== previous?.category_id)) {
      throw new AppError('Selecciona una categoría activa del catálogo.', 400);
    }
    content.category = category.name;
    content.stage ??= previous?.content.stage || stageFromAges(content.ageMin, content.ageMax);
    if (audio && audio !== 'keep') {
      const asset = decodeAudio(audio.base64);
      await client.query('insert into unicornio_question_audio (id, mime, content) values ($1,$2,$3) on conflict do nothing',
        [asset.id, asset.mime, asset.bytes]);
      audioId = asset.id;
    }
    const result = await client.query(`insert into unicornio_bank_question_versions (id, revision, content, audio_id, category_id)
      values ($1,$2,$3,$4,$5) on conflict do nothing returning *`, [id || randomUUID(), revision + 1, content, audioId, category.id]);
    if (!result.rowCount) throw conflict();
    return bankQuestion(result.rows[0]);
  });
}

async function resolveItems(client, items) {
  const rows = (await client.query(`select q.*, c.name as category_name from jsonb_array_elements($1::jsonb) with ordinality as i(ref, pos)
    join unicornio_bank_question_versions q on q.id = i.ref->>'id' and q.revision = (i.ref->>'revision')::int
    join unicornio_question_categories c on c.id=q.category_id
    order by i.pos`, [JSON.stringify(items)])).rows;
  if (rows.length !== items.length) throw new AppError('Una versión seleccionada no existe.', 400);
  return rows.map(bankQuestion);
}

async function saveProcess(id, data, actor) {
  if (Boolean(id) !== Boolean(data.revision)) throw conflict();
  return database.transaction(async (client) => {
    const year = (await client.query(`select id from unicornio_academic_years
      where $1 in (legacy_id, public_id::text)`, [data.academicYearId])).rows[0];
    if (!year) throw new AppError('Curso académico desconocido.', 400);
    checkProcessItems(await resolveItems(client, data.items));
    const params = [data.title, year.id, data.term, JSON.stringify(data.items), actor];
    const result = id
      ? await client.query(`update unicornio_evaluation_processes set title=$1, academic_year_id=$2, term=$3,
          items=$4, revision=revision+1, updated_at=now()
          where owner_id=$5 and id=$6 and revision=$7 and published_id is null returning id`, [...params, id, data.revision])
      : await client.query(`insert into unicornio_evaluation_processes (title, academic_year_id, term, items, owner_id)
          values ($1,$2,$3,$4,$5) returning id`, params);
    if (!result.rowCount) throw conflict();
    const row = (await client.query(processSelect() + ' where p.id=$1', [result.rows[0].id])).rows[0];
    return processView(row, actor);
  });
}

function compileProcess(items) {
  if (!items.length) throw new AppError('Añade al menos una pregunta antes de publicar.', 400);
  checkProcessItems(items);
  const ageMin = Math.max(...items.map((q) => q.ageMin));
  const ageMax = Math.min(...items.map((q) => q.ageMax));
  if (ageMin > ageMax) throw new AppError('Las preguntas deben compartir una franja de edad.', 400);
  if (items.some((q) => q.kind !== 'GENERAL' && !q.text.startsWith(temporalPrefix))) {
    throw new AppError('Selecciona el enunciado adaptado al periodo de dos meses.', 400);
  }
  const sentinelRules = [];
  const questions = items.map((item, index) => {
    const number = index + 1;
    const options = item.options.map(({ alert, ...option }) => {
      if (alert) sentinelRules.push({ questionNumbers: [number], value: option.value, severity: alert });
      return option;
    });
    return { number, type: 'LIKERT_SINGLE', required: item.kind !== 'GENERAL', bankId: item.id, revision: item.revision,
      ...(item.voices && !item.audioPreviewOnly ? { voices: item.voices } : {}),
      stage: item.stage, category: item.category, text: item.text, audioId: item.audioPreviewOnly ? null : item.audioId, options };
  });
  return { ageMin, ageMax, questions, scoringRules: { descriptiveOnly: true, bands: [], sentinelRules } };
}

async function publishProcess(id, data, actor) {
  return database.transaction(async (client) => {
    const row = (await client.query(processSelect() + ' where p.id=$1 and p.owner_id=$2 for update of p', [id, actor])).rows[0];
    if (!row) throw new AppError('Proceso no encontrado.', 404);
    if (row.published_id && row.revision === data.revision + 1) return processView(row, actor);
    if (row.published_id || row.revision !== data.revision) throw conflict();
    const definition = compileProcess(await resolveItems(client, row.items));
    const versionId = 'process-' + id;
    const hash = createHash('sha256').update(JSON.stringify(definition)).digest('hex');
    await client.query(`insert into unicornio_questionnaire_versions
      (id, family_key, version, title, short_title, age_min, age_max, instructions,
       response_scale, questions, scoring_rules, source_document, source_hash, status, published_at)
      values ($1,$1,'1',$2,$2,$3,$4,$5,'[]',$6,$7,'Banco de preguntas',$8,'PUBLISHED',now())`,
    [versionId, row.title, definition.ageMin, definition.ageMax,
      definition.questions.some((q) => !q.required) ? 'Lee cada pregunta y responde según el periodo que indique.' : 'Responde pensando en los dos últimos meses.',
      JSON.stringify(definition.questions), definition.scoringRules, hash]);
    await client.query(`update unicornio_evaluation_processes set published_id=$2, approved_by=$3,
      revision=revision+1, updated_at=now() where id=$1`, [id, versionId, actor]);
    return processView({ ...row, published_id: versionId, revision: row.revision + 1 }, actor);
  });
}

async function readAudio(id, user, participantIds = null) {
  let allowed = '';
  const params = [id];
  if (user.role === 'STUDENT') {
    const source = specificAudioSource(id);
    // The portal supplies a public UUID. Classroom sessions already hold a checked
    // membership and a locked list of participant IDs in their transaction.
    const portal = env.appProfile === 'production' && !participantIds;
    params.push(user.id);
    // Legacy catalog versions have no embedded audio IDs. Match the exact recorded question.
    params.push(source?.definitionId ?? null, source ? JSON.stringify([{ number: source.number, text: source.text }]) : null);
    if (!portal) params.push(getUserGroupAssignments(user.id).map((a) => a.groupId));
    if (participantIds) params.push(participantIds);
    const membership = portal ? `exists (
      select 1 from unicornio_users u
      join unicornio_group_assignments ga on ga.user_id=u.id and ga.role='STUDENT'
      join unicornio_groups g on g.id=ga.group_id
      where u.public_id=$2 and u.role='STUDENT' and u.status='ACTIVE'
        and coalesce(u.legacy_id,u.public_id::text)=p.student_id
        and coalesce(g.legacy_id,g.public_id::text)=c.group_id
        and ga.active_from<=now() and (ga.active_until is null or ga.active_until>now())
    )` : 'p.student_id=$2 and c.group_id=any($5::text[])';
    allowed = ` and exists (select 1 from unicornio_questionnaire_participants p
      join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
      join unicornio_questionnaire_versions v on v.id=p.questionnaire_version_id
      where ${membership} and p.status='IN_PROGRESS' and c.status='LIVE'
        ${participantIds ? 'and p.id=any($6::text[])' : ''}
        and (c.live_expires_at is null or c.live_expires_at>now())
        and ((v.status='EXPERIMENTAL' and v.id=$3 and v.questions @> $4::jsonb)
          or v.questions @> jsonb_build_array(jsonb_build_object('audioId', a.id))
          or exists (select 1 from jsonb_array_elements(v.questions) q
            cross join lateral jsonb_each_text(q->'voices') voice where voice.value=a.id)))`;
  }
  const result = await database.query('select mime, content from unicornio_question_audio a where id=$1' + allowed, params);
  if (!result.rowCount) throw new AppError('Audio no disponible.', 404);
  return result.rows[0];
}

module.exports = { initializeQuestionBank, workspace, questionHistory, createCategory, setCategoryArchived, saveQuestion, saveProcess,
  publishProcess, readAudio, compileProcess };
