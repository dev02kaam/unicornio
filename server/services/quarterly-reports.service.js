const { randomUUID } = require('node:crypto');
const { database } = require('../config/database');
const { territoryPath } = require('../utils/territory');
const { findUserById } = require('./users.service');
const { AppError } = require('../utils/errors');
const { answerAad, resultAad, professionalGroupIds: groupIds } = require('./questionnaires.service');
const { decryptQuestionnairePayload } = require('./questionnaire-crypto.service');
const { compareQuarters, minimumStudents } = require('./quarterly-comparison');

const unavailable = () => new AppError('Informe no disponible en tu ámbito de acceso.', 404);

async function territories(actor, executor) {
  const { rows } = await executor.query(`select coalesce(g.legacy_id,g.public_id::text) as storage_id,
    g.public_id as group_id, c.public_id as center_id
    from unicornio_groups g join unicornio_centers c on c.id=g.center_id
    where coalesce(g.legacy_id,g.public_id::text)=any($1::text[])`, [groupIds(actor)]);
  const aliases = new Map(rows.map((r) => [r.storage_id, r]));
  const allowed = new Set(groupIds(actor));
  const centers = new Map(database.getCollection('centers').map((c) => [c.id, c]));
  const scopes = new Map();
  function add(key, name, group) {
    if (!scopes.has(key)) scopes.set(key, { key, name, groups: new Set() });
    scopes.get(key).groups.add(group);
  }
  scopes.set('all', { key: 'all', name: 'Todos mis grupos', groups: new Set() });
  for (const group of database.getCollection('groups').filter((g) => allowed.has(g.id))) {
    const center = centers.get(group.centerId);
    if (!center) continue;
    const alias = aliases.get(group.id);
    add('all', 'Todos mis grupos', group.id);
    const parents = [];
    for (const node of territoryPath(center)) {
      parents.push(node.name);
      add(node.key, node.label + ' · ' + parents.join(' / '), group.id);
      if (node.key.startsWith('city:')) scopes.get(node.key).cityName = center.city?.trim().toLocaleLowerCase('es');
    }
    add('center:' + (alias?.center_id || center.id), 'Centro · ' + center.name, group.id);
    add('group:' + (alias?.group_id || group.id), 'Grupo · ' + group.name + ' · ' + center.name, group.id);
  }
  return scopes;
}

async function options(actor) {
  const [years, scopes] = await Promise.all([
    database.query('select public_id as key, name from unicornio_academic_years order by starts_on desc'),
    territories(actor, database),
  ]);
  return { years: years.rows, scopes: [...scopes.values()].map(({ key, name }) => ({ key, name })), minimumStudents };
}

const published = `join unicornio_evaluation_processes ep on ep.published_id=cv.questionnaire_version_id
  join unicornio_questionnaire_versions v on v.id=ep.published_id`;
const projection = "c.group_id, ep.term, v.id as version_id, ep.title, v.questions, v.scoring_rules->'sentinelRules' as alerts";

async function readAttempts(client, conditions, params) {
  // Only these scoped report transactions may read the other attempts needed for comparisons.
  await client.query("select set_config('app.quarterly_report_read','on',true)");
  const { rows } = await client.query(`select p.questionnaire_version_id as version_id, p.student_id,
      coalesce((select u.public_id::text from unicornio_users u where u.id=p.student_user_uuid
        or (p.student_user_uuid is null and u.legacy_id=p.student_id)),p.student_id) as learner, c.group_id, c.id as campaign_id,
      t.id as attempt_id, r.encrypted_payload as result,
      coalesce((select jsonb_agg(jsonb_build_array(a.question_number,a.encrypted_payload))
        from unicornio_questionnaire_answers a where a.attempt_id=t.id),'[]') as answers
    from unicornio_questionnaire_attempts t join unicornio_questionnaire_participants p on p.id=t.participant_id
    join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
    join unicornio_evaluation_processes ep on ep.published_id=p.questionnaire_version_id
    left join unicornio_questionnaire_results r on r.attempt_id=t.id
    where ` + conditions + ' order by coalesce(t.submitted_at,t.help_requested_at,t.started_at),t.id', params);
  return rows.map((r) => {
    const result = r.result && decryptQuestionnairePayload(r.result, resultAad(r.attempt_id, r.campaign_id, r.student_id));
    return { version_id: r.version_id, learner: r.learner, group_id: r.group_id,
      total: result?.completion?.status === 'COMPLETE' ? result.totalScore : null,
      answers: r.answers.map(([number, encrypted]) => ({
        number, value: decryptQuestionnairePayload(encrypted, answerAad(r.attempt_id, number, r.campaign_id, r.student_id)).value,
      })) };
  });
}

async function aggregate(actor, year, scope) {
  return database.transaction(async (client) => {
    const scopes = await territories(actor, client);
    let selected = scopes.get(scope);
    if (!selected && scope.startsWith('city:')) {
      // Older report links used a city name without its parent territory.
      const name = scope.slice(5);
      const matches = [...scopes.values()].filter((item) => item.key.startsWith('city:')
        && item.cityName === name);
      if (matches.length === 1) [selected] = matches;
    }
    const academicYear = (await client.query('select id,name from unicornio_academic_years where public_id=$1', [year])).rows[0];
    if (!selected || !academicYear) throw unavailable();
    const conditions = "c.created_by_user_id=$1 and c.group_id=any($2::text[]) and ep.academic_year_id=$3 and c.status='CLOSED'";
    const params = [actor, [...scopes.get('all').groups], academicYear.id];
    const definitions = await client.query(`select array_agg(c.id) as campaign_ids, ` + projection + `
      from unicornio_questionnaire_campaigns c join unicornio_questionnaire_campaign_versions cv on cv.campaign_id=c.id
      ` + published + ' where ' + conditions + ' group by c.group_id,ep.id,v.id', params);
    const campaignIds = [...new Set(definitions.rows.flatMap((row) => row.campaign_ids))];
    const attempts = await readAttempts(client, conditions + " and t.status='SUBMITTED' and c.id=any($4::text[])", [...params, campaignIds]);
    return { year: academicYear.name, scope: selected.name, minimumStudents,
      ...compareQuarters(definitions.rows, attempts, selected.groups) };
  });
}

const assignedAlert = ` from unicornio_questionnaire_alerts a
  join unicornio_questionnaire_participants p on p.id=a.participant_id and p.campaign_id=a.campaign_id
  join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
  join unicornio_groups g on coalesce(g.legacy_id,g.public_id::text)=c.group_id
  left join unicornio_evaluation_processes ep on ep.published_id=p.questionnaire_version_id
  join unicornio_academic_years y on y.id=coalesce(ep.academic_year_id,g.academic_year_id)
  where coalesce(a.owner_professional_legacy_id,c.created_by_user_id)=$1 and c.group_id=any($2::text[])
    and a.status in ('OPEN','ACKNOWLEDGED','TRANSFERRED')`;

async function individual(actor, alertId) {
  return database.transaction(async (client) => {
    const groups = groupIds(actor);
    const anchor = (await client.query('select p.student_id, c.id as campaign_id, c.center_id, y.id, y.name ' + assignedAlert
      + ' and a.id=$3 for share of a', [actor, groups, alertId])).rows[0];
    if (!anchor) throw unavailable();
    // The active alert opens this learner's history in the same year and center.
    // A transferred alert grants its attempt, never the other owner's whole campaign.
    const transferred = await client.query('select a.attempt_id ' + assignedAlert
      + ' and p.student_id=$3 and ep.academic_year_id=$4 and c.center_id=$5 and a.attempt_id is not null for share of a',
    [actor, groups, anchor.student_id, anchor.id, anchor.center_id]);
    const allowed = await client.query(`select t.id from unicornio_questionnaire_attempts t
      join unicornio_questionnaire_participants p on p.id=t.participant_id
      join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
      join unicornio_evaluation_processes ep on ep.published_id=p.questionnaire_version_id
      where p.student_id=$1 and c.center_id=$2 and ep.academic_year_id=$3 and c.group_id=any($4::text[])
      and ((c.created_by_user_id=$5 and t.status in ('SUBMITTED','HELP_REQUESTED')) or t.id=any($6::text[]))`,
    [anchor.student_id, anchor.center_id, anchor.id, groups, actor, transferred.rows.map((r) => r.attempt_id)]);
    const ids = allowed.rows.map((r) => r.id);
    const definitions = await client.query(`select distinct ` + projection + `
      from unicornio_questionnaire_attempts t join unicornio_questionnaire_participants p on p.id=t.participant_id
      join unicornio_questionnaire_campaigns c on c.id=p.campaign_id
      join unicornio_evaluation_processes ep on ep.published_id=p.questionnaire_version_id
      join unicornio_questionnaire_versions v on v.id=ep.published_id where t.id=any($1::text[]) and p.student_id=$2`,
    [ids, anchor.student_id]);
    const attempts = await readAttempts(client, 't.id=any($1::text[]) and p.student_id=$2', [ids, anchor.student_id]);
    await client.query(`insert into unicornio_questionnaire_audit_logs
      (id,actor_user_id,action,entity_type,entity_id,metadata,created_at)
      values ($1,$2,'QUARTERLY_REPORT_VIEWED','ALERT',$3,$4,now())`, [randomUUID(), actor, alertId, { attempts: ids }]);
    return { year: anchor.name, campaignId: anchor.campaign_id, studentName: findUserById(anchor.student_id)?.name || 'Alumno de la alerta',
      ...compareQuarters(definitions.rows, attempts, new Set(groups), true) };
  });
}

module.exports = { options, aggregate, individual };
