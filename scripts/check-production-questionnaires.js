const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

async function main() {
  const source = new URL(process.env.QUESTIONNAIRE_TEST_DATABASE_URL || '');
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(source.hostname));
  assert.match(source.pathname, /test/i);
  const suffix = randomUUID().replaceAll('-', '');
  const testName = `unicornio_flow_${suffix}`;
  const roleName = `unicornio_app_${suffix}`;
  const admin = new Pool({ connectionString: source.href, ssl: false });
  let setup;
  let database;
  try {
    await admin.query(`create database ${testName}`);
    await admin.query(`create role ${roleName} login password 'isolated-test-password' nobypassrls`);
    source.pathname = `/${testName}`;
    setup = new Pool({ connectionString: source.href, ssl: false });
    const applicationUrl = new URL(source);
    applicationUrl.username = roleName;
    applicationUrl.password = 'isolated-test-password';

    process.env.APP_PROFILE = 'demo';
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = applicationUrl.href;
    process.env.DATABASE_SSL_MODE = 'disable';
    process.env.QUESTIONNAIRE_PILOT_ENABLED = 'true';
    // Production behavior against a local test connection; no production
    // configuration or credentials are used by this subprocess.
    const config = require('../server/config/env');
    config.env = { ...config.env, appProfile: 'production' };
    ({ database } = require('../server/config/database'));
    const { runMigrations } = require('../server/migrations');
    const { ensureSchema, seedDemoCollections, seedDemoRelational, createDemoState } = require('../server/config/database');
    await runMigrations(setup);
    await ensureSchema(setup);
    await seedDemoCollections(setup);
    await seedDemoRelational(setup);
    await setup.query("update unicornio_users set birth_date = (current_date - interval '13 years')::date where legacy_id = '3'");
    const legal = createDemoState().legalTextVersions.find((version) => version.isActive);
    await setup.query(`insert into unicornio_legal_text_versions
      (id,version,title,content,content_hash,is_active,created_at,updated_at)
      values ($1,$2,$3,$4,encode(digest($4,'sha256'),'hex'),true,now(),now())`,
    [legal.id, legal.version, legal.title, legal.content]);
    await setup.query(`grant usage on schema public to ${roleName}`);
    await setup.query(`grant select,insert,update,delete on all tables in schema public to ${roleName}`);
    await setup.query(`grant usage,select on all sequences in schema public to ${roleName}`);
    await database.initialize();
    const { StaticKeyProvider } = require('../server/services/key-provider.service');
    const { configureQuestionnaireKeyProvider } = require('../server/services/questionnaire-crypto.service');
    configureQuestionnaireKeyProvider(new StaticKeyProvider({ currentVersion: 'test-v1', keys: { 'test-v1': Buffer.alloc(32, 7) } }));
    await require('../server/services/questionnaires.service').initializeQuestionnaireModule();

    const express = require('express');
    const request = require('supertest');
    const app = express();
    app.use(express.json());
    const identities = new Map();
    async function refreshIdentities() {
      const users = (await setup.query('select id, public_id, legacy_id, session_version from unicornio_users')).rows;
      users.forEach((user) => identities.set(user.legacy_id || user.public_id, user));
    }
    await refreshIdentities();
    app.use(require('express-session')({ secret:'isolated-test-session-secret',resave:false,saveUninitialized:false }));
    app.use((req, _res, next) => {
      const actor = identities.get(req.get('X-Test-Actor'));
      if (actor) Object.assign(req.session,{userId:actor.id,sessionVersion:actor.session_version});
      next();
    });
    app.use('/api/users', require('../server/routes/users.routes').usersRouter);
    app.use('/api/auth', require('../server/routes/auth.routes').authRouter);
    app.use('/api/invitations', require('../server/routes/invitations.routes').invitationsRouter);
    app.use('/api/territory', require('../server/routes/territory.routes').territoryRouter);
    app.use('/api/enrollment', require('../server/routes/enrollment.routes').enrollmentRouter);
    app.use('/api/me/pending-alerts',require('../server/routes/professional-alerts.routes').professionalAlertsRouter);
    const { staffTabletsRouter,classroomRouter } = require('../server/routes/classroom-tablets.routes');
    app.use('/api/tabletas',staffTabletsRouter);
    app.use('/api/aula',classroomRouter);
    app.use('/api', require('../server/routes/questionnaires.routes').questionnaireCatalogRouter);
    app.use('/api', require('../server/routes/consents.routes').consentsRouter);
    app.use('/api', require('../server/routes/questionnaires.routes').questionnairesRouter);
    app.use('/api', require('../server/routes/deletion-impact.routes').deletionImpactRouter);
    app.use(require('../server/middlewares/error.middleware').errorMiddleware);
    async function call(actor, method, path, body, status = 200) {
      const response = await request(app)[method](`/api${path}`).set('X-Test-Actor', actor).send(body);
      assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(response.body)}`);
      return response.body.data;
    }
    const initialCollections = (await setup.query('select name,data from unicornio_collections order by name')).rows;
    function visibleAnswerCount(professional, attemptId) {
      return database.runAsUser(identities.get(professional).id, async () => {
        const { rows } = await database.query('select count(*)::int as n from unicornio_questionnaire_answers where attempt_id=$1', [attemptId]);
        return rows[0].n;
      }, {legacyUserId:professional});
    }
    async function exercise({ professional, student, family, group }) {
      const catalog = await call(professional, 'get', '/questionnaire-definitions');
      assert.equal(catalog.definitions.length, 14);
      const selected = catalog.definitions.find((item) => item.familyKey === 'depressive-mood' && item.ageMin <= 13 && item.ageMax >= 13);
      assert.ok(selected);
      const created = await call(professional, 'post', '/questionnaire-campaigns', {
        title: 'Prueba de producción aislada', groupId: group, questionnaireVersionIds: [selected.id],
      }, 201);
      const campaignId = created.campaign.id;
      assert.equal(created.campaign.createdByUserId, identities.get(professional).public_id);
      assert.equal(created.campaign.group.id, group);
      assert.ok((await call(professional, 'get', '/questionnaire-campaigns')).campaigns.some((c) => c.id === campaignId));
      await call('11', 'get', `/questionnaire-campaigns/${campaignId}/monitor`, undefined, 404);
      const monitor = await call(professional, 'get', `/questionnaire-campaigns/${campaignId}/monitor`);
      const participant = monitor.participants.find((p) => p.student.id === identities.get(student).public_id);
      assert.ok(participant);
      await call('13', 'post', `/consents/${participant.consentId}/accept`, {}, 404);
      await call(family, 'post', `/consents/${participant.consentId}/accept`, {});
      await call(family, 'post', `/consents/${participant.consentId}/accept`, {});
      const consentPath = '/consents/' + participant.consentId;
      const studentId = identities.get(student).public_id;
      const listed = (await call(professional, 'get', '/consents')).consents.find((c) => c.id === participant.consentId);
      const detail = (await call(professional, 'get', consentPath)).consent;
      const status = (await call(professional, 'get', '/students/' + studentId + '/consent-status')).status;
      assert.deepEqual(status.student, { id: studentId });
      assert.ok(!Object.hasOwn(status, 'familyUser'));
      for (const consent of [listed, detail, status.consent]) {
        assert.deepEqual(consent.student, { id: studentId });
        for (const field of ['familyUser', 'familyUserId', 'requestedByUser', 'revocationReason']) {
          assert.ok(!Object.hasOwn(consent, field));
        }
      }
      const audit = (await call(professional, 'get', consentPath + '/audit')).audit;
      assert.ok(audit.length);
      for (const entry of audit) assert.deepEqual(Object.keys(entry).sort(), ['action','createdAt','id','newStatus','previousStatus']);
      assert.ok((await call(family, 'get', consentPath)).consent.student.name);
      await call(professional, 'post', `/questionnaire-campaigns/${campaignId}/open`, {});
      const assignments = await call(student, 'get', '/me/questionnaire-assignments');
      assert.ok(assignments.assignments.some((a) => a.campaignId === campaignId));
      await call('12', 'post', `/questionnaire-participants/${participant.id}/attempts`, {}, 404);
      const started = await call(student, 'post', `/questionnaire-participants/${participant.id}/attempts`, {}, 201);
      const attemptId = started.attempt.id;
      const { voices } = started.definition.questions[0];
      assert.deepEqual(Object.keys(voices).sort(), ['orion', 'sol']);
      assert.deepEqual(voices, selected.questions[0].voices);
      for (const id of Object.values(voices)) {
        await request(app).get('/api/evaluation-design/audio/' + id).set('X-Test-Actor', student)
          .set('Range', 'bytes=0-31').expect(206).expect('Content-Length', '32');
      }
      const other = catalog.definitions.find((d) => d.familyKey === 'depressive-mood' && d.ageMax === 12);
      await call(student, 'get', '/evaluation-design/audio/' + other.questions[0].voices.luna, undefined, 404);
      await call(student, 'put', `/questionnaire-attempts/${attemptId}/answers`, { questionNumber: 1, value: 'NEVER' });
      const resumed = await call(student, 'post', `/questionnaire-participants/${participant.id}/attempts`, {}, 201);
      assert.equal(resumed.answers.length, 1);
      await call(student, 'post', `/questionnaire-attempts/${attemptId}/submit`, {});
      await call(student, 'get', '/evaluation-design/audio/' + voices.sol, undefined, 404);
      assert.deepEqual(Object.keys(participant.student), ['id']);
      assert.equal(await visibleAnswerCount(professional, attemptId), 0);
      await call(professional, 'get', `/questionnaire-campaigns/${campaignId}/results/${identities.get(student).public_id}`, undefined, 404);
      await call('11', 'get', `/questionnaire-campaigns/${campaignId}/results/${identities.get(student).public_id}`, undefined, 404);
    }
    const group = (await setup.query("select public_id from unicornio_groups where legacy_id='group-1'")).rows[0].public_id;
    // Reconstruct two historical campaigns with the pre-import permission model.
    await setup.query('alter table unicornio_questionnaire_campaigns alter column external_permissions set default false');
    await exercise({ professional: '6', student: '3', family: '5', group });
    // Accounts provisioned after migration have no legacy ID. Their new
    // campaigns must also populate UUID foreign keys required by RLS.
    const newUsers = {};
    for (const role of ['PROFESSIONAL', 'STUDENT', 'FAMILY']) {
      newUsers[role] = (await setup.query(`insert into unicornio_users
        (email,name,role,birth_date) values ($1,$2,$3,(current_date - interval '13 years')::date)
        returning id,public_id`, [`${role.toLowerCase()}@new-test.local`, `Nuevo ${role}`, role])).rows[0];
    }
    const centerId = (await setup.query("select id from unicornio_centers where legacy_id='center-1'")).rows[0].id;
    const newGroup = (await setup.query(`insert into unicornio_groups (center_id,name)
      values ($1,'Grupo sin identificador antiguo') returning id,public_id`, [centerId])).rows[0];
    for (const role of ['PROFESSIONAL', 'STUDENT']) {
      await setup.query(`insert into unicornio_center_assignments (user_id,center_id,role,is_primary)
        values ($1,$2,$3,true)`, [newUsers[role].id, centerId, role]);
      await setup.query(`insert into unicornio_group_assignments (user_id,group_id,role,is_primary)
        values ($1,$2,$3,true)`, [newUsers[role].id, newGroup.id, role]);
    }
    await setup.query('insert into unicornio_family_links (family_user_id,student_user_id) values ($1,$2)',
      [newUsers.FAMILY.id, newUsers.STUDENT.id]);
    await refreshIdentities();
    await exercise({
      professional: newUsers.PROFESSIONAL.public_id, student: newUsers.STUDENT.public_id,
      family: newUsers.FAMILY.public_id, group: newGroup.public_id,
    });
    const designer = '/evaluation-design';
    await setup.query('alter table unicornio_questionnaire_campaigns alter column external_permissions set default true');
    await call('3', 'get', designer + '/workspace', undefined, 403);
    const workspace = await call('6', 'get', designer + '/workspace');
    const bank = await call('6', 'get', designer + '/workspace?view=bank');
    assert.equal(bank.questions.length, 392);
    assert.ok(bank.questions.every((q) => !q.options && !q.voices));
    assert.ok(JSON.stringify(bank).length < JSON.stringify(workspace).length / 3);
    await call('3','get',designer + '/workspace?view=bank',undefined,403);
    const questionBody = {
      revision: 0, text: 'Durante los dos últimos meses, he disfrutado de las actividades.',
      category: 'Participación', ageMin: 9, ageMax: 18, audio: null,
      options: [{ value: 'YES', label: 'Sí', points: 4, alert: 'ORANGE' }, { value: 'NO', label: 'No', points: 0, alert: null }],
    };
    const question = await call('6', 'post', designer + '/questions', questionBody, 201);
    assert.equal(question.stage, 'BOTH');
    const categoryPath = designer + '/categories';
    const category = await call('6', 'post', categoryPath, { name: 'Convivencia de prueba' }, 201);
    await call('6', 'post', categoryPath, { name: ' convivencia  de PRUEBA ' }, 409);
    await call('3', 'put', categoryPath + '/' + category.id, { archived: true }, 403);
    const secondary = await call('11', 'post', designer + '/questions',
      { ...questionBody, categoryId: category.id, stage: 'SECONDARY' }, 201);
    assert.equal(secondary.category, category.name);
    await call('6', 'put', categoryPath + '/' + category.id, { archived: true });
    await call('11', 'post', designer + '/questions', { ...questionBody, categoryId: category.id, stage: 'SECONDARY' }, 400);
    await call('11', 'put', designer + '/questions/' + secondary.id,
      { ...questionBody, revision: 1, categoryId: category.id, stage: 'PRIMARY' });
    const shared = await call('11', 'get', designer + '/workspace');
    assert.ok(shared.categories.find((c) => c.id === category.id).archived);
    assert.equal(shared.questions.find((q) => q.id === secondary.id && q.revision === 1).stage, 'SECONDARY');
    await call('6', 'put', categoryPath + '/' + category.id, { archived: false });
    const general = workspace.questions.find((q) => q.id === 'GEN_SEC_CTX_001');
    assert.equal(workspace.questions.filter((q) => q.kind === 'GENERAL').length, 70);
    const specific = workspace.questions.filter((q) => q.revision === 3 && q.code);
    assert.equal(specific.length, 320);
    const recorded = specific.find((q) => q.code === 'ESP_PRI_DEP_001');
    const previous = workspace.questions.find((q) => q.id === recorded.id && q.revision === 2);
    assert.equal(recorded.revision, 3);
    assert.equal(recorded.text, previous.text);
    assert.deepEqual(recorded.options, previous.options);
    assert.equal(previous.audioId, null);
    assert.equal(previous.code, recorded.code);
    for (const code of ['ESP_SEC_ACO_040','ESP_SEC_SUI_020']) {
      const current = bank.questions.find((q) => q.code === code);
      assert.equal(current.revision,4);
      const history = await call('6','get',designer + '/questions/' + current.id);
      assert.deepEqual(history.map((q) => q.revision),[4,3,2,1]);
      assert.match(history[1].text, /, en este momento /);
      assert.equal(current.text,history[1].text.replace(', en este momento ', ', '));
      assert.deepEqual(history[0].options,history[1].options);
      assert.equal(history[0].audioPreviewOnly,true);
    }
    await call('3','get',designer + '/questions/' + recorded.id,undefined,403);
    const conditional = workspace.questions.filter((q) => q.kind === 'CONDITIONAL');
    assert.equal(conditional.length, 2);
    await request(app).get('/api' + designer + '/audio/' + conditional[0].voices.nico)
      .set('X-Test-Actor', '6').set('Range', 'bytes=0-31').expect(206);
    await call('6', 'put', designer + '/questions/' + conditional[0].id, { ...questionBody, revision: 1 }, 400);
    const edit = { ...questionBody, revision: 3, audio: 'keep', stage: recorded.stage, categoryId: recorded.categoryId };
    await call('6', 'put', designer + '/questions/' + recorded.id, edit, 400);
    const edited = await call('6', 'put', designer + '/questions/' + recorded.id, { ...edit, text: recorded.text });
    assert.deepEqual(edited.voices, recorded.voices);
    const removed = await call('6','put',designer + '/questions/' + recorded.id,
      { ...edit, revision:4, text:recorded.text, audio:null });
    assert.equal(removed.code,recorded.code);
    assert.equal(removed.audioId,null);
    assert.equal(removed.voices,undefined);
    await require('../server/services/evaluation-design.service').initializeQuestionBank();
    const audioCount = await setup.query("select count(*)::int as n from unicornio_question_audio where id=encode(digest(content,'sha256'),'hex')");
    assert.equal(audioCount.rows[0].n, 782);
    const draftBody = { revision: 0, title: 'Proceso trimestral', academicYearId: workspace.years[0].id,
      term: 1, items: [{ id: question.id, revision: 1 }, { id: general.id, revision: general.revision }] };
    const draft = await call('6', 'post', designer + '/processes', draftBody, 201);
    await call('6', 'post', designer + '/processes', { ...draftBody, items: [{ id: conditional[0].id, revision: 1 }] }, 400);
    const currentSafety = specific.filter((q) => q.audioPreviewOnly);
    assert.deepEqual(currentSafety.map((q) => q.code).sort(), ['ESP_PRI_ACO_040','ESP_PRI_SUI_020','ESP_SEC_ACO_040','ESP_SEC_SUI_020']);
    const items = [recorded, ...currentSafety.filter((q) => q.stage === 'PRIMARY')].map(({ id, revision }) => ({ id, revision }));
    const voiced = await call('6', 'post', designer + '/processes', { ...draftBody, items }, 201);
    await call('6', 'post', designer + '/processes/' + voiced.id + '/publish', { revision: 1, approved: true });
    const published = (await call('6', 'get', '/questionnaire-definitions')).definitions.find((d) => d.id === 'process-' + voiced.id);
    const compact = await call('6','get',designer + '/workspace?view=processes');
    assert.equal(compact.processes.find((p) => p.id === draft.id).academicYearId, draftBody.academicYearId);
    assert.deepEqual(compact.questions.filter((q) => q.id === recorded.id).map((q) => q.revision),[5,3]);
    const catalog = await call('6','get','/questionnaire-definitions?view=summary');
    assert.ok(catalog.definitions.some((d) => d.id === published.id));
    assert.equal(catalog.families.find((f) => f.key === published.familyKey).shortLabel,published.shortTitle);
    assert.equal(catalog.definitions.find((d) => d.id === published.id).academicYearId, draftBody.academicYearId);
    assert.ok(catalog.definitions.every((d) => !d.questions));
    assert.deepEqual(published.questions[0].voices, recorded.voices);
    assert.equal(published.questions[0].required, true);
    for (const q of published.questions.slice(1)) {
      assert.equal(q.audioId, null);
      assert.equal(q.voices, undefined);
      assert.equal(q.required, true);
    }
    const processPath = designer + '/processes/' + draft.id;
    const primaryRef = { id: 'GEN_PRI_CTX_001', revision: 1 };
    const secondaryRef = { id: 'GEN_SEC_HAB_001', revision: 1 };
    await call('6', 'post', designer + '/processes', { ...draftBody, items: [primaryRef, secondaryRef] }, 400);
    await call('6', 'put', processPath, { ...draftBody, revision: 1, items: [secondaryRef, primaryRef] }, 400);
    // An older draft can contain mixed stages. Recheck at publication, then allow its owner to repair it.
    const legacy = await call('6', 'post', designer + '/processes', { ...draftBody, items: [primaryRef] }, 201);
    await setup.query('update unicornio_evaluation_processes set items=$1 where id=$2',
      [JSON.stringify([primaryRef, secondaryRef]), legacy.id]);
    await call('6', 'post', designer + '/processes/' + legacy.id + '/publish', { revision: 1, approved: true }, 400);
    await call('6', 'put', designer + '/processes/' + legacy.id, { ...draftBody, revision: 1, items: [secondaryRef] });
    await call('11', 'post', processPath + '/publish', { revision: 1, approved: true }, 404);
    await call('6', 'post', processPath + '/publish', { revision: 1, approved: false }, 400);
    const edits = await Promise.all([1, 2].map(() => request(app).put('/api' + designer + '/questions/' + question.id)
      .set('X-Test-Actor', '6').send({ ...questionBody, revision: 1, options: questionBody.options.map((o) => ({ ...o, points: 12 })) })));
    assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
    await call('6', 'post', processPath + '/publish', { revision: 1, approved: true });
    await call('6', 'put', processPath, { ...draftBody, revision: 2 }, 409);
    const campaign = (await call('6', 'post', '/questionnaire-campaigns', { groupId: group,
      questionnaireVersionIds: ['process-' + draft.id], title: draft.title }, 201)).campaign;
    const campaignPath = '/questionnaire-campaigns/' + campaign.id;
    const participant = (await call('6', 'get', campaignPath + '/monitor')).participants.find((p) => p.student.id === identities.get('3').public_id);
    assert.equal(participant.consentId,null);
    const permit = {groupId:group,studentId:identities.get('3').public_id,status:'ACCEPTED',date:'2025-01-15',evidence:'Documento de prueba A',revision:null};
    const permissionFor = (studentId) => '/enrollment/students/' + studentId + '/evaluation-permission';
    const familyPermission = permissionFor(permit.studentId);
    const centerName = (await setup.query('select name from unicornio_centers where id=$1', [centerId])).rows[0].name;
    const pendingPermission = {centerName, status:'PENDING', date:null};
    assert.deepEqual(await call('5','get',familyPermission), pendingPermission);
    const familyBatch = '/enrollment/family/evaluation-permissions';
    assert.deepEqual(await call('5','get',familyBatch), [{studentId:permit.studentId,...pendingPermission}]);
    await call('6','get',familyBatch,undefined,403);
    await call('13','get',familyPermission,undefined,404);
    await call('6','get',familyPermission,undefined,403);
    await call('11','put','/enrollment/permission',permit,404);
    await call('5','put','/enrollment/permission',permit,403);
    await call('6','put','/enrollment/permission',permit);
    assert.deepEqual(await call('5','get',familyPermission), {centerName, status:'ACCEPTED', date:permit.date});
    await call('6', 'post', campaignPath + '/open', {});
    const started = await call('3', 'post', '/questionnaire-participants/' + participant.id + '/attempts', {}, 201);
    assert.equal(started.definition.questions[0].revision, 1);
    assert.deepEqual(started.definition.questions[0].options[0], { value: 'YES', label: 'Sí' });
    assert.deepEqual(started.definition.questions[1].voices, general.voices);
    for (const id of Object.values(general.voices)) {
      await request(app).get('/api' + designer + '/audio/' + id).set('X-Test-Actor', '3')
        .set('Range', 'bytes=0-31').expect(206).expect('Content-Length', '32');
    }
    const outsideProcess = workspace.questions.find((q) => q.id === 'GEN_SEC_CTX_002');
    await call('3', 'get', designer + '/audio/' + outsideProcess.voices.sol, undefined, 404);
    const attemptPath = '/questionnaire-attempts/' + started.attempt.id;
    await call('3', 'put', attemptPath + '/answers', { questionNumber: 1, value: 'OFTEN' }, 400);
    await call('3', 'put', attemptPath + '/answers', { questionNumber: 1, value: 'YES' });
    const pending = (await call('6', 'get', '/me/pending-alerts')).pending;
    assert.deepEqual(Object.keys(pending).sort(), ['campaignId','id','receipt','total','type']);
    assert.equal('/questionnaire-campaigns/' + pending.campaignId, campaignPath);
    assert.equal(pending.type, 'AUTOMATED_SENTINEL');
    const alertPath = '/questionnaire-alerts/' + pending.id;
    for (const actor of ['1','2','3','5']) {
      await call(actor, 'get', '/me/pending-alerts', undefined, 403);
      await call(actor, 'get', alertPath + '/detail', undefined, 403);
    }
    await call('11', 'get', alertPath + '/detail', undefined, 404);
    const inProgress = (await call('6', 'get', alertPath + '/detail')).result;
    assert.equal(inProgress.student.id, identities.get('3').public_id);
    assert.equal(inProgress.results[0].attemptStatus, 'IN_PROGRESS');
    assert.equal(inProgress.results[0].answers.length, 1);
    assert.equal(await visibleAnswerCount('6', started.attempt.id), 1);
    const notice = (await call('6', 'get', '/notifications')).notifications.find((n) => n.href.includes(pending.id));
    await call('6','post','/notifications/' + notice.id + '/read', {});
    assert.equal((await call('6', 'get', '/me/pending-alerts')).pending.id, pending.id);
    await Promise.all([1,2].map(() => call('6', 'post', alertPath + '/acknowledge', {receipt:pending.receipt})));
    assert.equal((await call('6', 'get', '/me/pending-alerts')).pending, null);
    assert.equal((await setup.query("select count(*)::int as n from unicornio_questionnaire_audit_logs where entity_id=$1 and action='ALERT_ACKNOWLEDGED'", [pending.id])).rows[0].n, 1);
    const audit = (await setup.query("select * from unicornio_questionnaire_audit_logs where entity_id=$1 and action='RESULTS_VIEWED'",[pending.id])).rows[0];
    assert.equal(audit.metadata.attemptId, started.attempt.id);
    assert.equal(audit.entity_type, 'ALERT');
    await call('3', 'post', attemptPath + '/submit', {});
    const report = (await call('6', 'get', campaignPath + '/results/' + identities.get('3').public_id)).result.results[0];
    assert.equal(report.totalScore, 4);
    assert.equal(report.band, null);
    const reportApi = designer + '/reports';
    await call('3','get',reportApi + '/options',undefined,403);
    const reportOptions = await call('6','get',reportApi + '/options');
    const quarterlyPath = reportApi + '/quarterly?year=' + reportOptions.years[0].key;
    await call('6','get',quarterlyPath + '&studentId=3',undefined,400);
    await call('6','get',quarterlyPath + '&scope=group:unknown',undefined,404);
    assert.equal((await call('6','get',quarterlyPath)).questions.length,0);
    await call('6','post',campaignPath + '/close',{});
    const summary = await call('6','get',quarterlyPath);
    assert.deepEqual(summary.questions.find((q) => q.kind==='SCORE').terms[0], { status:'PROTECTED' });
    assert.deepEqual(summary.questions.find((q) => q.kind==='CHOICE').terms[0], { status:'EMPTY' });
    const activeAlert = (await call('6','get',campaignPath + '/alerts')).alerts.find((a) => a.canViewQuarterly);
    const personalPath = reportApi + '/alerts/' + activeAlert.id;
    await call('11','get',personalPath,undefined,404);
    // The active alert allows comparison with the same student's authorized history,
    // even when a different term did not trigger an alert.
    const secondTerm = await call('6','post',designer + '/processes', { ...draftBody, term:2, items:[...draftBody.items].reverse() },201);
    await call('6','post',designer + '/processes/' + secondTerm.id + '/publish',{revision:1,approved:true});
    const secondCampaign = (await call('6','post','/questionnaire-campaigns',{groupId:group,
      questionnaireVersionIds:['process-' + secondTerm.id],title:'Segundo trimestre'},201)).campaign;
    const secondPath = '/questionnaire-campaigns/' + secondCampaign.id;
    const secondParticipant = (await call('6','get',secondPath+'/monitor')).participants.find((p) => p.student.id === identities.get('3').public_id);
    assert.equal(secondParticipant.consentStatus,'ACCEPTED');
    await call('6','post',secondPath+'/open',{});
    const secondAttempt = (await call('3','post','/questionnaire-participants/'+secondParticipant.id+'/attempts',{},201)).attempt.id;
    await call('3','put','/questionnaire-attempts/'+secondAttempt+'/answers',{questionNumber:2,value:'NO'});
    await call('3','post','/questionnaire-attempts/'+secondAttempt+'/submit',{});
    await call('6','post',secondPath+'/close',{});
    const detail = await call('6','get',personalPath);
    assert.deepEqual(detail.processes[0].terms[0], { status:'AVAILABLE', count:1, mean:4 });
    assert.deepEqual(detail.processes[0].terms[1], { status:'AVAILABLE', count:1, mean:0 });
    assert.equal(detail.questions.find((q) => q.kind==='SCORE').terms[1].label,'No');
    assert.equal(detail.questions.find((q) => q.kind==='SCORE').terms[0].mean,4);
    assert.equal((await setup.query("select count(*)::int as n from unicornio_questionnaire_audit_logs where action='QUARTERLY_REPORT_VIEWED' and entity_id=$1", [activeAlert.id])).rows[0].n,1);
    const colleague = newUsers.PROFESSIONAL;
    const membership = await setup.query(`insert into unicornio_group_assignments (user_id,group_id,role,is_primary)
      select $1,id,'PROFESSIONAL',false from unicornio_groups where public_id=$2 returning id`,[colleague.id,group]);
    await call(colleague.public_id,'get',alertPath+'/detail',undefined,404);
    await call('6','post',alertPath+'/transfer',{targetProfessionalId:colleague.public_id,note:'Continúa la atención en el grupo.'});
    await call('6','get',alertPath+'/detail',undefined,404);
    const assigned = (await call(colleague.public_id,'get','/me/pending-alerts')).pending;
    assert.equal(assigned.id,pending.id);
    assert.equal((await call(colleague.public_id,'get',alertPath+'/detail')).result.results[0].answers.length,1);
    await call(colleague.public_id,'post',alertPath+'/transfer',{targetProfessionalId:identities.get('6').public_id,note:'Retoma la atención en el grupo.'});
    await call(colleague.public_id,'get',alertPath+'/detail',undefined,404);
    await call('6','post',alertPath+'/acknowledge',{receipt:pending.receipt},404);
    await setup.query('delete from unicornio_group_assignments where id=$1',[membership.rows[0].id]);
    await call('6','post','/questionnaire-alerts/'+activeAlert.id+'/resolve',{note:'Revisión finalizada.'});
    await call('6','get',personalPath,undefined,404);
    if (pending.id !== activeAlert.id) {
      await call('6','get','/questionnaire-alerts/'+activeAlert.id+'/detail',undefined,404);
      await call('6','post',alertPath+'/resolve',{note:'Finalizado el seguimiento de la respuesta.'});
    }
    await call('6','get',alertPath+'/detail',undefined,404);
    assert.equal(await visibleAnswerCount('6', started.attempt.id), 0);
    // Moves are tested through the same HTTP and non-owner database role as the other flows.
    const tree = await call('1', 'get', '/territory');
    const sourceCenter = tree.find((c) => c.groups.some((g) => g.id === group));
    const targetCenter = tree.find((c) => c.id !== sourceCenter.id);
    const targetGroup = (await call('11', 'get', '/territory'))[0].groups[0].id;
    const learnerPath = '/territory/students/' + identities.get('3').public_id;
    const rosterPath = '/territory/groups/' + group + '/students';
    const canonicalConsent = (await setup.query(`insert into unicornio_consents
      (student_user_id,family_user_id,center_id,legal_version_id,requested_by_user_id,status)
      values ($1,$2,$3,$4,$5,'REVOKED') returning id, public_id`,
    [identities.get('3').id, identities.get('5').id, centerId, legal.id, identities.get('4').id])).rows[0];
    for (const actor of ['1','2','4','6']) {
      const entries = await call(actor, 'get', rosterPath);
      const pupil = entries.find((r) => r.id === identities.get('3').public_id);
      assert.deepEqual(Object.keys(pupil).sort(), ['evaluationPermission','id','permissions']);
      assert.equal(pupil.evaluationPermission,'ACCEPTED');
      assert.equal(pupil.permissions.general, 'REVOKED');
      assert.ok(pupil.permissions.campaigns.ACCEPTED >= 1);
    }
    assert.ok(!Object.hasOwn(await call('1', 'get', learnerPath), 'name'));
    assert.equal(sourceCenter.groups.find((g) => g.id === group).stage, 'PRIMARIA');
    await call('11', 'get', rosterPath, undefined, 404);
    await call('2', 'get', '/territory/groups/' + newGroup.public_id + '/students', undefined, 404);
    await call('3', 'get', rosterPath, undefined, 403);
    assert.deepEqual((await call('6', 'get', '/territory')).flatMap((c) => c.groups.map((g) => g.id)), [group]);
    assert.deepEqual(sourceCenter.path.map((part) => part.name), ['España', 'Comunidad de Madrid', 'Madrid', 'Madrid']);
    await call('3', 'get', '/territory', undefined, 403);
    await call('9', 'get', learnerPath, undefined, 404);
    await call('6', 'get', learnerPath, undefined, 403);
    const newLocation = { country: 'España', region: 'Otra región', province: 'Otra provincia', city: 'Madrid' };
    const editLocation = '/territory/centers/' + targetCenter.id + '/location';
    await call('9', 'put', editLocation, newLocation, 403);
    await call('1', 'put', editLocation, newLocation);
    assert.notEqual((await call('11', 'get', '/territory'))[0].path[3].key, sourceCenter.path[3].key);
    const beforeMove = await call('6', 'get', quarterlyPath + '&scope=group:' + group);
    for (const part of sourceCenter.path) {
      assert.ok(reportOptions.scopes.some((scope) => scope.key === part.key));
      assert.deepEqual((await call('6', 'get', quarterlyPath + '&scope=' + part.key)).questions, beforeMove.questions);
    }
    const today = (await setup.query("select (now() at time zone 'Europe/Madrid')::date::text as today")).rows[0].today;
    const ongoing = (await call('6', 'post', '/questionnaire-campaigns', { groupId: group,
      questionnaireVersionIds: ['process-' + draft.id], title: 'Campaña en curso durante el traslado' }, 201)).campaign;
    const ongoingPath = '/questionnaire-campaigns/' + ongoing.id;
    const ongoingParticipant = (await call('6', 'get', ongoingPath + '/monitor')).participants.find((p) => p.student.id === identities.get('3').public_id);
    assert.equal(ongoingParticipant.consentStatus,'ACCEPTED');
    await call('6', 'post', ongoingPath + '/open', {});
    const tabletPlan = '/tabletas/sesiones/' + ongoing.id;
    await call('11','get',tabletPlan,undefined,404);
    await call('2','get',tabletPlan,undefined,403);
    assert.ok((await call('6','get','/tabletas/grupos/' + group + '/sesiones')).some((s) => s.id === ongoing.id));
    const tabletStudent = identities.get('3').public_id;
    const tabletA = request.agent(app);
    const tabletB = request.agent(app);
    const device = async (agent,method,path,body,status = 200) => {
      const response = await agent[method]('/api/aula/' + path).send(body);
      assert.equal(response.status,status,method + ' ' + path + ' ' + JSON.stringify(response.body));
      return response.body.data;
    };
    const firstCode = (await device(tabletA,'post','preparar',{})).code;
    const nextCode = (await device(tabletB,'post','preparar',{})).code;
    const bind = {studentId:tabletStudent,revision:null,number:4,code:firstCode};
    await call('6','put',tabletPlan + '/asignacion',bind);
    const state = await device(tabletA,'get','estado');
    assert.equal(state.state,'READY');
    assert.ok(!JSON.stringify(state).includes(tabletStudent));
    await device(tabletA,'post','questionnaire-participants/' + participant.id + '/attempts',{},403);
    const tabletStart = 'questionnaire-participants/' + ongoingParticipant.id + '/attempts';
    const attemptOnTablet = (await device(tabletA,'post',tabletStart,{},201)).attempt.id;
    const tabletAnswers = 'questionnaire-attempts/' + attemptOnTablet + '/answers';
    await device(tabletA,'put',tabletAnswers,{questionNumber:1,value:'YES'});
    await tabletA.get('/api/aula/audio/' + general.voices.sol).set('Range','bytes=0-31').expect(206);
    await tabletA.get('/api/users/' + tabletStudent).expect(401);
    const row = (await call('6','get',tabletPlan)).students.find((s) => s.studentId === tabletStudent);
    await call('6','put',tabletPlan + '/asignacion',{...bind,number:9,code:nextCode},409);
    await call('6','put',tabletPlan + '/asignacion',{...bind,revision:row.revision,number:9,code:nextCode});
    await device(tabletA,'get','estado',undefined,403);
    await device(tabletA,'put',tabletAnswers,{questionNumber:1,value:'NO'},403);
    const resumedOnTablet = await device(tabletB,'post',tabletStart,{},201);
    assert.equal(resumedOnTablet.attempt.id,attemptOnTablet);
    assert.deepEqual(resumedOnTablet.answers,[{questionNumber:1,value:'YES'}]);
    const tabletHistory = (await call('6','get',tabletPlan)).history;
    assert.deepEqual(tabletHistory.map((h) => h.number),[9,4]);
    assert.ok(tabletHistory[1].endedAt);
    const renumber = {studentId:tabletStudent,revision:tabletHistory[0].id,number:12};
    await call('6','put',tabletPlan + '/asignacion',{...renumber,code:nextCode},409);
    assert.equal((await device(tabletB,'post',tabletStart,{},201)).attempt.id,attemptOnTablet);
    await call('6','put',tabletPlan + '/asignacion',renumber);
    assert.equal((await device(tabletB,'post',tabletStart,{},201)).attempt.id,attemptOnTablet);
    assert.deepEqual((await call('6','get',tabletPlan)).history.map((a) => a.number),[12,9,4]);
    const permissionPath = '/enrollment/permission';
    const currentPermission = async () => (await call('6','get','/enrollment/groups/'+group)).find((p) => p.id===tabletStudent);
    await call('6','put',permissionPath,{...permit,status:'REVOKED',date:'2025-02-01',evidence:'Retirada de prueba',revision:(await currentPermission()).revision});
    assert.deepEqual(await call('5','get',familyPermission), {centerName, status:'REVOKED', date:'2025-02-01'});
    await device(tabletB,'get','estado',undefined,403);
    await call('3','put','/questionnaire-attempts/'+attemptOnTablet+'/answers',{questionNumber:1,value:'NO'},409);
    await call('6','put',permissionPath,{...permit,date:'2025-03-01',evidence:'Nueva autorización de prueba',revision:(await currentPermission()).revision});
    await device(tabletB,'get','estado',undefined,403);
    await call('6','put',tabletPlan+'/asignacion',{...bind,number:12,code:(await device(tabletB,'post','preparar',{})).code});
    const ongoingAttempt = (await call('3', 'post', '/questionnaire-participants/' + ongoingParticipant.id + '/attempts', {}, 201)).attempt.id;
    const helpPath = '/questionnaire-attempts/' + ongoingAttempt + '/help';
    await Promise.all([1,2].map(() => call('3','post',helpPath,{})));
    const helpAlert = (await call('6','get',ongoingPath+'/alerts')).alerts.find((item) => item.type === 'MANUAL_HELP');
    assert.ok(helpAlert);
    const familyNotice = (await call('5','get','/notifications')).notifications.find((n) => n.kind === 'FAMILY_HELP_NOTICE');
    assert.ok(familyNotice);
    assert.equal(familyNotice.student.id, tabletStudent);
    assert.ok(familyNotice.student.name);
    await call('5','post','/notifications/' + familyNotice.id + '/read', {});
    const familyId = identities.get('5').id;
    const readCanonical = () => database.runAsUser(familyId, () =>
      database.query('select id from unicornio_consents where id=$1', [canonicalConsent.id]));
    const readNotice = () => database.runAsUser(familyId, () =>
      database.query('select id from unicornio_notifications where id=$1', [familyNotice.id]), {legacyUserId: '5'});
    assert.equal((await readCanonical()).rowCount, 1);
    assert.equal((await readNotice()).rowCount, 1);
    const helpCampaign = (await call('6','post','/questionnaire-campaigns', { groupId: group,
      questionnaireVersionIds: ['process-' + draft.id], title: 'Ayuda después de finalizar el vínculo' }, 201)).campaign;
    const helpCampaignPath = '/questionnaire-campaigns/' + helpCampaign.id;
    await call('6','post',helpCampaignPath + '/open', {});
    const pupil = (await call('6','get',helpCampaignPath + '/monitor')).participants.find((p) => p.student.id === tabletStudent);
    const newAttempt = (await call('3','post','/questionnaire-participants/' + pupil.id + '/attempts', {}, 201)).attempt.id;
    const sibling = newUsers.STUDENT.public_id;
    const familyPath = '/users/' + identities.get('5').public_id;
    const both = {previousLinkedStudentIds:[tabletStudent],linkedStudentIds:[tabletStudent,sibling],
      familyRelationships:[{studentId:tabletStudent,relationship:'Madre',previousRelationship:null},
        {studentId:sibling,relationship:'Tutor/a legal'}]};
    await call('5','patch',familyPath,both,403);
    await call('1','patch',familyPath,both);
    await call('1','patch',familyPath,both,409);
    const children = async () => (await call('5','get','/auth/me')).user.context.children.map((c) => c.linkedStudent.id).sort();
    assert.deepEqual(await children(), [tabletStudent,sibling].sort());
    const familyContext = (await call('5','get','/auth/me')).user.context;
    assert.equal(familyContext.children.find((c) => c.linkedStudent.id === tabletStudent).relationship,'Madre');
    assert.equal(familyContext.children.find((c) => c.linkedStudent.id === sibling).relationship,'Tutor/a legal');
    await call('1','patch',familyPath,{familyRelationships:[{studentId:tabletStudent,relationship:'Padre',previousRelationship:null}]},409);
    const siblingNotice = randomUUID();
    await setup.query(`insert into unicornio_notifications (id,recipient_user_id,family_student_id,kind,title,body,created_at)
      values ($1,'5',$2,'FAMILY_HELP_NOTICE','Solicitud de ayuda recibida','Aviso de prueba',now())`,[siblingNotice,sibling]);
    assert.equal((await call('5','get','/notifications')).notifications.find((n) => n.id === siblingNotice).student.id, sibling);
    const registration = { name:'Familia de prueba',role:'FAMILY',email:'hogar@example.test',
      password:'FamiliaFicticia-2026', linkedStudentIds:[tabletStudent,sibling],
      familyRelationships:[{studentId:tabletStudent,relationship:'Padre'}] };
    const createdFamily = (await call('1','post','/users',registration,201)).user;
    await refreshIdentities();
    for (const guardian of ['5', createdFamily.id]) {
      assert.deepEqual(await call(guardian,'get',familyPermission), {centerName, status:'ACCEPTED', date:'2025-03-01'});
      assert.deepEqual(await call(guardian,'get',permissionFor(sibling)), pendingPermission);
    }
    assert.deepEqual(createdFamily.linkedStudentIds.sort(), [tabletStudent,sibling].sort());
    assert.ok((await call('1','get','/users')).users.find((u) => u.id === createdFamily.id).linkedStudentIds.includes(sibling));
    const guardians = (await call('3','get','/auth/me')).user.context.linkedGuardians;
    assert.ok(guardians.some((g) => g.relationship === 'Madre'));
    assert.ok(guardians.some((g) => g.relationship === 'Padre' && g.name === registration.name));
    assert.ok(guardians.every((g) => Object.keys(g).sort().join(',') === 'name,relationship'));
    assert.ok(!JSON.stringify((await call('5','get','/auth/me')).user.context).includes(registration.name));
    const siblingConsent = (await setup.query(`insert into unicornio_consents
      (student_user_id,family_user_id,center_id,legal_version_id,requested_by_user_id,status)
      values ($1,$2,$3,$4,$5,'ACCEPTED') returning public_id`,
    [newUsers.STUDENT.id,familyId,centerId,legal.id,identities.get('4').id])).rows[0];
    await call('5','post','/consents/' + siblingConsent.public_id + '/revoke', {reason:'Retirada para este hijo'});
    const revokedSibling = (await call('5','get','/consents/' + siblingConsent.public_id)).consent;
    assert.equal(revokedSibling.status, 'REVOKED');
    assert.equal(revokedSibling.revocationReason, 'Retirada para este hijo');
    assert.ok((await call('5','get','/consents?studentId=' + tabletStudent)).consents.some((c) => c.status === 'ACCEPTED'));
    await call('1','patch',familyPath,{previousLinkedStudentIds:[tabletStudent,sibling],linkedStudentIds:[sibling]});
    await call('5','get',familyPermission,undefined,404);
    assert.deepEqual((await call('5','get',familyBatch)).map((row) => row.studentId),[sibling]);
    assert.equal((await call(createdFamily.id,'get',familyPermission)).status, 'ACCEPTED');
    assert.deepEqual(await children(), [sibling]);
    await call('5','post','/notifications/' + siblingNotice + '/read', {});
    assert.equal((await call('5','get','/consents/' + siblingConsent.public_id)).consent.student.id, sibling);
    assert.ok((await call('5','get','/consents?studentId=' + sibling)).consents.every((c) => c.studentId === sibling));
    assert.equal((await readCanonical()).rowCount, 0);
    assert.equal((await readNotice()).rowCount, 0);
    assert.ok(!(await call('5','get','/consents')).consents.some((c) => c.studentId === tabletStudent));
    await call('5','get','/consents/' + canonicalConsent.public_id, undefined, 404);
    await call('5','get','/students/' + tabletStudent + '/consent-status', undefined, 403);
    assert.ok(!(await call('5','get','/notifications')).notifications.some((n) => n.id === familyNotice.id));
    await call('5','post','/notifications/' + familyNotice.id + '/read', {}, 404);
    await call('3','post','/questionnaire-attempts/' + newAttempt + '/help', {});
    const newAlert = (await call('6','get',helpCampaignPath + '/alerts')).alerts.find((a) => a.type === 'MANUAL_HELP');
    assert.ok(newAlert);
    assert.equal((await setup.query("select id from unicornio_notifications where alert_id=$1 and kind='FAMILY_HELP_NOTICE'", [newAlert.id])).rowCount, 0);
    await call('1','patch',familyPath,{linkedStudentIds:[tabletStudent],previousLinkedStudentIds:[sibling]});
    assert.deepEqual((await device(tabletB,'get','estado')).help,[{id:ongoingParticipant.id,received:false}]);
    await call('6','post','/questionnaire-alerts/'+helpAlert.id+'/acknowledge',{receipt:helpAlert.receipt});
    assert.deepEqual((await device(tabletB,'get','estado')).help,[{id:ongoingParticipant.id,received:true}]);
    assert.equal((await setup.query("select count(*)::int as n from unicornio_questionnaire_audit_logs where entity_id=$1 and action='HELP_REQUESTED'",[ongoingAttempt])).rows[0].n,1);
    const transfer = { originCenter: sourceCenter.id, originGroup: group, centerId: targetCenter.id, groupId: targetGroup,
      revision: null, requestId: randomUUID(), date: today };
    const oldRequest = randomUUID();
    await setup.query(`insert into unicornio_consent_records
      (id,student_id,family_user_id,center_id,legal_text_version_id,campaign_id,status,requested_by_user_id,created_at,updated_at)
      values ($1,'3','5','center-1',$2,$3,'PENDING','4',now(),now())`,[oldRequest,legal.id,randomUUID()]);
    const familySummary = async () => (await call('5','get','/auth/session')).user.context.children[0].requestSummary;
    assert.ok((await familySummary()).pending > 0);
    await call('4', 'post', learnerPath + '/transfers', transfer, 404);
    await call('1', 'post', learnerPath + '/transfers', { ...transfer, groupId: group }, 404);
    await call('1', 'post', learnerPath + '/transfers', transfer, 201);
    await call('1', 'post', learnerPath + '/transfers', transfer, 201);
    await call('1', 'post', learnerPath + '/transfers', { ...transfer, requestId: randomUUID() }, 409);
    const moved = await call('9', 'get', learnerPath);
    assert.equal((await familySummary()).pending,0);
    assert.equal((await call('5','get','/consents/' + oldRequest)).consent.previousCenter,true);
    for (const action of ['accept','reject']) await call('5','post','/consents/' + oldRequest + '/' + action,{},409);
    assert.deepEqual(await call('5','get',familyPermission), {centerName:targetCenter.name, status:'PENDING', date:null});
    await device(tabletB,'get','estado',undefined,403);
    assert.ok(!(await call('6', 'get', rosterPath)).some((r) => r.id === moved.id));
    const destinationRoster = await call('11', 'get', '/territory/groups/' + targetGroup + '/students');
    assert.deepEqual(destinationRoster.find((r) => r.id === moved.id).permissions, { general: 'UNRECORDED', campaigns: {} });
    assert.equal(moved.groupId, targetGroup);
    assert.equal(moved.history.length, 1);
    assert.equal(moved.history[0].date, today);
    assert.equal(moved.history[0].scheduled, false);
    await call('4', 'get', learnerPath, undefined, 404);
    await call('11', 'get', campaignPath + '/results/' + moved.id, undefined, 404);
    assert.equal(destinationRoster.find((r) => r.id === moved.id).evaluationPermission,'PENDING');
    await call('3', 'post', '/questionnaire-participants/' + participant.id + '/attempts', {}, 404);
    await call('3', 'put', '/questionnaire-attempts/' + ongoingAttempt + '/answers', { questionNumber: 1, value: 'YES' }, 403);
    await call('3', 'get', designer + '/audio/' + general.voices.sol, undefined, 404);
    assert.ok(!(await call('3', 'get', '/me/questionnaire-assignments')).assignments.some((a) => a.campaignId === ongoing.id));
    assert.deepEqual((await call('6', 'get', quarterlyPath + '&scope=group:' + group)).questions, beforeMove.questions);
    await call('6', 'get', campaignPath + '/results/' + moved.id, undefined, 404);
    const future = (await setup.query("select ((now() at time zone 'Europe/Madrid')::date+3)::text as date")).rows[0].date;
    await call('1', 'post', learnerPath + '/transfers', { originCenter: targetCenter.id, originGroup: targetGroup,
      centerId: sourceCenter.id, groupId: group, requestId: randomUUID(), revision: moved.revision, date: future }, 201);
    const scheduled = await call('1', 'get', learnerPath);
    assert.equal(scheduled.history[0].scheduled, true);
    assert.equal(scheduled.groupId, targetGroup);
    const professionalColumns = (await call('6','get','/enrollment/options')).columns;
    const adminColumns = (await call('1','get','/enrollment/options')).columns;
    const baseRow = ['alumno-externo-1','Alumno de prueba','2013-04-04','tutor@example.test','Tutor de prueba','autorizado','2025-01-15','Papel A'];
    const csv = (columns,items) => [columns,...items].map((r) => columns.map((_,i) => r[i] || '').join(';')).join('\n');
    const batch = {groupId:group,csv:csv(professionalColumns,[[...baseRow,'','Padre'],
      [...baseRow.slice(0,3),'tutor2@example.test','Otra tutora',...baseRow.slice(5),'','madre'],
      ['alumno-externo-2','Segunda alumna','2014-06-07',...baseRow.slice(3,5),'','','']])};
    await call('11','post','/enrollment/preview',batch,403);
    await call('2','post','/enrollment/preview',batch,403);
    const preview = await call('6','post','/enrollment/preview',batch);
    assert.deepEqual(preview.counts,{student:2,family:2,link:3,permission:1});
    assert.equal((await setup.query('select count(*)::int as n from unicornio_enrollment_references')).rows[0].n,0);
    await call('6','post','/enrollment/confirm',{...batch,token:preview.token});
    assert.deepEqual((await call('6','post','/enrollment/preview',batch)).counts,{});
    const oldTemplate = professionalColumns.filter((column) => column !== 'parentesco');
    assert.deepEqual((await call('6','post','/enrollment/preview',{groupId:group,csv:csv(oldTemplate,[baseRow])})).counts,{});
    const correctRole = {groupId:group,csv:csv(professionalColumns,[[...baseRow,'','Tutora legal']])};
    const correction = await call('6','post','/enrollment/preview',correctRole);
    assert.deepEqual(correction.counts,{updateRelationship:1});
    const conflicting = {groupId:group,csv:csv(professionalColumns,[[...baseRow,'','Padre'],[...baseRow,'','Madre']])};
    assert.equal((await call('6','post','/enrollment/preview',conflicting)).valid,false);
    await call('6','post','/enrollment/confirm',{...correctRole,token:correction.token});
    assert.deepEqual((await call('6','post','/enrollment/preview',correctRole)).counts,{});
    const importedGuardians = (await setup.query(`select f.email,l.relationship from unicornio_family_links l
      join unicornio_users f on f.id=l.family_user_id join unicornio_users s on s.id=l.student_user_id
      join unicornio_enrollment_references r on r.student_id=s.public_id::text
      where r.reference='alumno-externo-1' order by f.email`)).rows;
    assert.deepEqual(Object.fromEntries(importedGuardians.map((r) => [r.email,r.relationship])),
      {'tutor@example.test':'Tutor/a legal','tutor2@example.test':'Madre'});
    assert.equal((await setup.query("select count(*)::int as n from unicornio_family_links l join unicornio_users f on l.family_user_id=f.id where f.email='tutor@example.test'")).rows[0].n,2);
    const {rows:[imported]}=await setup.query("select student_id from unicornio_enrollment_references where reference='alumno-externo-1'");
    const externalRow = (await call('6','get','/enrollment/groups/'+group)).find((p) => p.id===imported.student_id);
    await call('6','put',permissionPath,{...permit,studentId:imported.student_id,status:'REVOKED',date:'2025-02-01',evidence:'Retirada',revision:externalRow.revision});
    assert.equal((await call('6','post','/enrollment/preview',batch)).valid,false);
    const pathFields = ['España','Aragón','Huesca','Jaca','TEST-JACA','Centro de prueba','2030-2031','1º A'];
    const adminBatch = {groupId:null,csv:csv(adminColumns,[[...pathFields,'altas-test-3',...baseRow.slice(1,3),'','','','','']])};
    const adminPreview=await call('1','post','/enrollment/preview',adminBatch);
    assert.deepEqual(adminPreview.counts,{year:1,center:1,group:1,student:1});
    await call('1','post','/enrollment/confirm',{...adminBatch,token:adminPreview.token});
    assert.deepEqual((await call('1','post','/enrollment/preview',adminBatch)).counts,{});
    assert.ok(!(await call('4', 'get', '/territory/groups/' + group + '/students')).some((s) => s.id === moved.id));
    assert.ok((await call('9', 'get', '/territory/groups/' + targetGroup + '/students')).some((s) => s.id === moved.id));
    const professional = newUsers.PROFESSIONAL.public_id;
    const learner = newUsers.STUDENT.public_id;
    await call(professional, 'put', '/enrollment/permission', {
      groupId:newGroup.public_id, studentId:learner, status:'ACCEPTED', date:'2025-01-15', evidence:'Prueba de aula', revision:null,
    });
    async function startClass(version) {
      const { campaign } = await call(professional, 'post', '/questionnaire-campaigns', {
        groupId:newGroup.public_id, questionnaireVersionIds:[version], title:'Prueba de seguimiento',
      }, 201);
      const path = '/questionnaire-campaigns/' + campaign.id;
      await call(professional, 'post', path + '/open', {});
      const { participants } = await call(professional, 'get', path + '/monitor');
      const { attempt } = await call(learner, 'post', '/questionnaire-participants/' + participants[0].id + '/attempts', {}, 201);
      return { path, id:campaign.id, attempt:'/questionnaire-attempts/' + attempt.id };
    }
    for (const resolve of [true, false]) {
      const lesson = await startClass('anger-regulation-13-18-v1');
      const answer = (questionNumber) => call(learner, 'put', lesson.attempt + '/answers', { questionNumber, value:'OFTEN' });
      const nextAlert = async () => (await call(professional, 'get', '/me/pending-alerts')).pending;
      await answer(5);
      const first = await nextAlert();
      const previous = '/questionnaire-alerts/' + first.id;
      await call(professional, 'post', previous + '/acknowledge', {receipt:first.receipt});
      if (resolve) await call(professional, 'post', previous + '/resolve', {note:'Intervención de prueba'});
      assert.equal(await nextAlert(), null);
      await Promise.all([answer(11), answer(11)]);
      const urgent = await nextAlert();
      assert.ok(urgent, 'Una señal roja posterior requiere una nueva confirmación');
      assert.equal(urgent.total, 1);
      const current = (await call(professional, 'get', lesson.path + '/alerts')).alerts.find((a) => a.id === urgent.id);
      assert.equal(current.severity, 'RED');
      await call(professional, 'post', previous + '/acknowledge', {receipt:first.receipt}, 404);
      await call(professional, 'post', '/questionnaire-alerts/' + urgent.id + '/acknowledge', {receipt:urgent.receipt});
      await answer(11);
      assert.equal(await nextAlert(), null);
      await call(professional, 'post', lesson.path + '/close', {});
    }
    const expired = await startClass('anger-regulation-13-18-v1');
    const response = {questionNumber:1, value:'NEVER'};
    await call(learner, 'put', expired.attempt + '/answers', response);
    await setup.query("update unicornio_questionnaire_campaigns set live_expires_at=now()-interval '1 minute' where id=$1", [expired.id]);
    await call(learner, 'put', expired.attempt + '/answers', response, 409);
    await call(learner, 'post', expired.attempt + '/help', {}, 409);
    await call(learner, 'post', expired.attempt + '/submit', {}, 409);
    await call(professional, 'post', expired.path + '/close', {});
    const selfConcept = await startClass('self-concept-13-18-v1');
    for (let questionNumber=1; questionNumber<=20; questionNumber++) {
      await call(learner, 'put', selfConcept.attempt + '/answers', { questionNumber, value:'NEVER' });
    }
    await call(learner, 'post', selfConcept.attempt + '/submit', {});
    await call(professional, 'post', selfConcept.path + '/close', {});
    await call(learner, 'post', selfConcept.attempt + '/submit', {});
    const signal = (await call(professional, 'get', selfConcept.path + '/alerts')).alerts[0];
    const scoreDetail = (await call(professional, 'get', '/questionnaire-alerts/' + signal.id + '/detail')).result.results[0];
    assert.equal(scoreDetail.totalScore, 60);
    assert.equal(scoreDetail.answers.length, 20);
    assert.ok(scoreDetail.answers.every((a) => a.points === 3 && a.rawPoints === 0 && a.label === 'Nunca'));

    const teacherInput = { role:'TEACHER', name:'Docente de prueba', schoolId:sourceCenter.id,
      groupId:group, email:'docente.nuevo@example.test', password:'DocenteFicticio2026!' };
    await call('6','post','/users',teacherInput,403);
    await call('1','post','/users',{...teacherInput,schoolId:targetCenter.id},404);
    const teacher = (await call('1','post','/users',teacherInput,201)).user;
    assert.equal(teacher.schoolId,sourceCenter.id);
    assert.equal(teacher.groupId,group);
    assert.equal(teacher.passwordHash,undefined);
    await call('1','post','/users',teacherInput,409);
    await refreshIdentities();
    await call(teacher.id,'get','/auth/me');
    const editTeacher = '/users/'+teacher.id;
    await call('1','patch',editTeacher,{schoolId:targetCenter.id, groupId:group, name:'Cambio inválido'},404);
    assert.equal((await call('1','get',editTeacher)).user.name,teacherInput.name);
    await call('1','patch',editTeacher,{schoolId:targetCenter.id, name:'Docente actualizado',password:'OtroDocenteFicticio2026!'});
    await call(teacher.id,'get','/auth/me',undefined,401);
    const updatedTeacher = (await call('1','get','/users')).users.find((u) => u.id===teacher.id);
    assert.equal(updatedTeacher.name,'Docente actualizado');
    assert.equal(updatedTeacher.schoolId,targetCenter.id);
    assert.equal(updatedTeacher.groupId,null);
    await call('1','patch','/users/'+imported.student_id,{schoolId:targetCenter.id},409);
    await call('1','patch','/users/'+imported.student_id,{role:'TEACHER'},409);
    await call('1','delete','/users/'+identities.get('1').public_id,{},409);
    await refreshIdentities();
    assert.equal((await call('1','get','/deletion-impact'+editTeacher)).impact.action,'desactivar');
    await call('1','delete',editTeacher,{});
    await call(teacher.id,'get','/auth/me',undefined,401);
    assert.equal((await call('1','get',editTeacher)).user.isActive,false);

    const activateStudent = {role:'STUDENT', studentUserId:imported.student_id, groupId:group,
      centerId:sourceCenter.id, email:'alumno.activado@example.test'};
    const accept = {name:'Nombre en enlace', password:'ClaveDePrueba-2026'};
    await call('1','post','/invitations',{...activateStudent,groupId:newGroup.public_id},404);
    await call('1','post','/invitations',{...activateStudent,studentUserId:randomUUID()},404);
    const issue = async (input) => (await call('1','post','/invitations',input,201)).token;
    const redeem = async (token, status=201) => call('','post','/invitations/'+token+'/accept',accept,status);
    assert.equal((await call('1','get','/users')).users.find((u) => u.id===imported.student_id).canActivate,true);
    const first = await issue(activateStudent);
    const second = await issue({...activateStudent,email:'cambio@example.test'});
    const activated = (await call('','post','/invitations/activate',{token:first,password:accept.password},201)).user;
    assert.equal(activated.id, imported.student_id);
    assert.equal(activated.name, baseRow[1]);
    assert.equal(activated.internalId,undefined);
    assert.equal((await call('1','get','/users')).users.find((u) => u.id===activated.id).canActivate,false);
    await redeem(first,410);
    await redeem(second,410);
    const signedIn = await call('','post','/auth/login',{email:activated.email,password:accept.password});
    assert.equal(signedIn.user.id,imported.student_id);
    const activatedPupil = (await call('1','get','/users/'+imported.student_id)).user;
    assert.equal(activatedPupil.birthDate,baseRow[2]);
    assert.equal(activatedPupil.groupId,group);
    assert.equal((await call('6','get','/enrollment/groups/'+group)).find((p) => p.id===activated.id).status,'REVOKED');
    const parent = (await call('1','get','/users')).users.find((u) => u.email===baseRow[3]);
    const familyActivation = {role:'FAMILY',studentUserId:imported.student_id,email:parent.email};
    await call('1','post','/invitations',{...familyActivation,studentUserId:learner},404);
    const familyActivationId = await issue(familyActivation);
    assert.equal((await redeem(familyActivationId)).user.id,parent.id);
    assert.deepEqual((await call('1','get','/users/'+parent.id)).user.linkedStudentIds,parent.linkedStudentIds);
    assert.equal((await call('','post','/auth/login',{email:parent.email,password:accept.password})).user.id,parent.id);
    await call('1','post','/invitations',familyActivation,404);
    const newFamilyLink = await issue({...familyActivation,email:'familiar-nuevo@example.test'});
    await call('','post','/invitations/activate',{token:newFamilyLink,password:accept.password},410);
    assert.equal((await redeem(newFamilyLink)).user.name,accept.name);

    const onCall = (await call('1','post','/users',{...teacherInput, role:'PROFESSIONAL',
      email:'guardia@example.test',groupId:newGroup.public_id},201)).user;
    await refreshIdentities();
    const handoff = await startClass('anger-regulation-13-18-v1');
    const handoffAnswer = (questionNumber) => call(learner,'put',handoff.attempt+'/answers',{questionNumber,value:'OFTEN'});
    await handoffAnswer(5);
    const orange = (await call(professional,'get',handoff.path+'/alerts')).alerts[0];
    await call(professional,'post','/questionnaire-alerts/'+orange.id+'/transfer',{
      targetProfessionalId:onCall.id,note:'Relevo de prueba',
    });
    await handoffAnswer(11);
    const red = (await call(onCall.id,'get','/me/pending-alerts')).pending;
    assert.equal(red.total,1);
    assert.notEqual(red.id,orange.id);
    await call('1','delete','/users/'+onCall.id,{},409);
    await call(onCall.id,'post','/questionnaire-alerts/'+red.id+'/resolve',{note:'Revisión de la señal roja'});
    await call(professional,'post',handoff.path+'/close',{});

    const adminId = identities.get('1').public_id;
    const adminLogin = {email:'administracion@example.test',password:'EjemploEmergencia2026!'};
    await call('1','patch','/users/'+adminId,adminLogin);
    Object.assign(config.env,{ realDataPilotEnabled:true,localAdultAuthEnabled:false,
      emergencyAdminTotpSecret:'JBSWY3DPEHPK3PXP',
      oidc:{enabled:true,issuer:'https://example.test',clientId:'example',audience:'example',redirectUri:'https://example.test/callback'} });
    assert.deepEqual(await call('','get','/auth/login-methods'),{oidcEnabled:true,adminTotpRequired:true});
    await call('','post','/auth/login',adminLogin,401);
    const {generateTotp} = require('../server/services/totp.service');
    const access = await call('','post','/auth/login',{...adminLogin,mfaCode:generateTotp(config.env.emergencyAdminTotpSecret)});
    assert.equal(access.user.id,adminId);
    await call('','post','/auth/login',{email:onCall.email,password:teacherInput.password},401);
    assert.deepEqual((await setup.query('select name,data from unicornio_collections order by name')).rows, initialCollections);
    assert.deepEqual(database.state.users, []);
    console.log('Production questionnaire flow passed with public UUIDs, legacy data, encryption and a non-owner RLS role.');
  } finally {
    await database?.getPool()?.end();
    await setup?.end();
    await admin.query(`drop database if exists ${testName} with (force)`);
    await admin.query(`drop role if exists ${roleName}`);
    await admin.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
