const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { database } = require('../config/database');
const { env } = require('../config/env');
const { AppError } = require('../utils/errors');
const { getUserGroupAssignments } = require('../utils/organization.helpers');
const { familyStudentIds } = require('../models/user.model');
const questionnaires = require('./questionnaires.service');
const { readAudio } = require('./evaluation-design.service');

const unavailable = () => new AppError('Este dispositivo ya no tiene una evaluación disponible. Avisa al profesional.', 403);
const missing = () => new AppError('Sesión no disponible en tu grupo.', 404);
const conflict = () => new AppError('El reparto ha cambiado. Actualiza la lista antes de confirmar.', 409);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const available = (row) => ['AVAILABLE','IN_PROGRESS'].includes(row.status);
const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const sessionOpen = "c.status in ('READY','CONSENT_PENDING','LIVE') and (c.live_expires_at is null or c.live_expires_at>clock_timestamp())";
const sessionStatus = "case when c.status='LIVE' and c.live_expires_at<=clock_timestamp() then 'EXPIRED' else c.status end";

function assertGroup(actor, groupId) {
  if (actor.role !== 'PROFESSIONAL' || !getUserGroupAssignments(actor.id).some((a) => a.groupId === groupId)) throw missing();
}

async function sessions(actor, groupId) {
  questionnaires.ensureQuestionnairePilotAvailable();
  assertGroup(actor, groupId);
  return (await database.query(`select c.id,c.title,${sessionStatus} as status from unicornio_questionnaire_campaigns c
    where c.group_id=$1 and c.created_by_user_id=$2 and (${sessionOpen} or exists
      (select 1 from unicornio_tablet_assignments a where a.campaign_id=c.id))
    order by (${sessionOpen}) desc,c.created_at desc,c.id`, [groupId,actor.id])).rows;
}

async function campaignForOwner(client, actor, id, history = false) {
  const c = (await client.query(`select c.*,(${sessionOpen}) as editable,${sessionStatus} as display_status from unicornio_questionnaire_campaigns c
    where c.id=$1 and c.created_by_user_id=$2`, [id,actor.id])).rows[0];
  if (!c || (!history && !c.editable)) throw missing();
  assertGroup(actor,c.group_id);
  return c;
}

const participantSelect = `select p.id,p.student_id,p.family_user_id,p.consent_id,p.status,p.help_received_at,v.short_title
  from unicornio_questionnaire_participants p join unicornio_questionnaire_versions v on v.id=p.questionnaire_version_id
  where p.campaign_id=$1 and ($2::text is null or p.student_id=$2) and p.ineligible_reason is null
    and p.status in ('AVAILABLE','IN_PROGRESS','HELP_REQUESTED','SUBMITTED')`;

async function participants(client, campaign, studentId = null) {
  const params = [campaign.id,studentId];
  if (env.appProfile === 'demo') {
    database.refreshDemoPlacements();
    const state = database.state;
    const users = new Map(state.users.filter((u) => u.isActive).map((u) => [u.id,u]));
    const members = new Set(state.userGroupAssignments.filter((a) => a.isActive && a.groupId === campaign.group_id).map((a) => a.userId));
    if (!members.has(campaign.created_by_user_id) || users.get(campaign.created_by_user_id)?.role !== 'PROFESSIONAL'
      || !state.groups.some((g) => g.id === campaign.group_id && g.centerId === campaign.center_id && g.isActive)
      || !state.centers.some((c) => c.id === campaign.center_id && c.isActive)) return [];
    const legal = new Set(state.legalTextVersions.filter((v) => v.isActive).map((v) => v.id));
    const external = new Map((await client.query('select student_id,status from unicornio_evaluation_permissions where center_id=$1',
      [campaign.center_id])).rows.map((r) => [r.student_id,r.status]));
    const consents = new Map(state.consents.filter((c) => c.campaignId === campaign.id && c.centerId === campaign.center_id
      && legal.has(c.legalTextVersionId) && c.status === 'ACCEPTED'
      && (!c.expiresAt || Date.parse(c.expiresAt) > Date.now())).map((c) => [c.id,c]));
    return (await client.query(participantSelect,params)).rows.filter((p) => {
      const consent = consents.get(p.consent_id);
      if (!members.has(p.student_id) || users.get(p.student_id)?.role !== 'STUDENT') return false;
      if (campaign.external_permissions || external.has(p.student_id)) return external.get(p.student_id) === 'ACCEPTED';
      return familyStudentIds(users.get(p.family_user_id)).includes(p.student_id) && consent?.studentId === p.student_id
        && consent.familyUserId === p.family_user_id;
    }).map((p) => ({ ...p, student_name: users.get(p.student_id).name }));
  }
  // Prefer the current relational consent when it supersedes its legacy counterpart.
  return (await client.query(`select p.*,u.name as student_name from (${participantSelect}) p
    join unicornio_users u on p.student_id in (u.legacy_id,u.public_id::text) and u.status='ACTIVE' and u.role='STUDENT'
    left join unicornio_users f on p.family_user_id in (f.legacy_id,f.public_id::text) and f.status='ACTIVE' and f.role='FAMILY'
    left join unicornio_evaluation_permissions e on e.student_id=p.student_id and e.center_id=$4
    join unicornio_groups g on $3 in (g.legacy_id,g.public_id::text) and g.status='ACTIVE'
    join unicornio_centers c on c.id=g.center_id and $4 in (c.legacy_id,c.public_id::text) and c.status='ACTIVE'
    join unicornio_users owner on $5 in (owner.legacy_id,owner.public_id::text) and owner.status='ACTIVE' and owner.role='PROFESSIONAL'
    left join unicornio_consent_records old on old.id=p.consent_id and old.student_id=p.student_id
      and old.family_user_id=p.family_user_id and old.center_id=$4 and old.campaign_id=$1
    left join lateral (select r.id,r.status,r.expires_at,r.legal_version_id from unicornio_consents r
      where r.student_user_id=u.id and r.family_user_id=f.id and r.center_id=c.id and r.campaign_id=$1
        and (r.public_id::text=p.consent_id or r.legal_version_id=old.legal_text_version_id)
      order by r.updated_at desc,r.id limit 1) cur on true
    left join unicornio_legal_text_versions v on v.id=coalesce(cur.legal_version_id,old.legal_text_version_id) and v.is_active
    where (e.status='ACCEPTED' or (e.status is null and not $6 and v.id is not null and coalesce(cur.status,old.status)='ACCEPTED'
      and coalesce(case when cur.id is null then old.expires_at else cur.expires_at end,'infinity')>clock_timestamp()
      and exists (select 1 from unicornio_family_links l where l.family_user_id=f.id and l.student_user_id=u.id
        and l.active_from<=now() and (l.active_until is null or l.active_until>now()))))
      and exists (select 1 from unicornio_group_assignments a where a.user_id=u.id and a.group_id=g.id and a.role='STUDENT'
        and a.active_from<=now() and (a.active_until is null or a.active_until>now()))
      and exists (select 1 from unicornio_group_assignments a where a.user_id=owner.id and a.group_id=g.id and a.role='PROFESSIONAL'
        and a.active_from<=now() and (a.active_until is null or a.active_until>now()))
    order by p.id`, [...params,campaign.group_id,campaign.center_id,campaign.created_by_user_id,campaign.external_permissions])).rows;
}

async function plan(actor, id) {
  questionnaires.ensureQuestionnairePilotAvailable();
  return database.transaction(async (client) => {
    const campaign = await campaignForOwner(client,actor,id,true);
    const roster = campaign.editable ? await participants(client,campaign) : [];
    const history = (await client.query(`select id,student_id as "studentId",tablet_number as number,assigned_at as "assignedAt",
      coalesce(ended_at,case when not $2 then coalesce(least($3::timestamptz,$4::timestamptz),$5::timestamptz) end) as "endedAt"
      from unicornio_tablet_assignments where campaign_id=$1 order by assigned_at desc,id`,
    [id,campaign.editable,campaign.closed_at,campaign.live_expires_at,campaign.updated_at])).rows;
    const active = new Map(history.filter((a) => campaign.editable && !a.endedAt).map((a) => [a.studentId,a]));
    const exampleId = env.appProfile === 'demo' && !env.realDataPilotEnabled
      && database.state.groups.find((g) => g.id === campaign.group_id)?.demoEnrollmentId;
    const accounts = new Map(exampleId ? database.state.users.filter((u) => u.demoEnrollmentId === exampleId
      && u.isActive && u.role === 'STUDENT' && u.passwordHash).map((u) => [u.id,u.email]) : []);
    // El reparto físico no cambia cuando alguien termina o pide ayuda.
    const byAccount = exampleId && !active.size && roster.every((p) => accounts.has(p.student_id));
    const eligible = new Map(roster.filter((p) => byAccount || available(p)).map((p) => [p.student_id,p.student_name]));
    const used = new Set([...active.values()].map((a) => a.number));
    let number = 1;
    const students = [...eligible.keys()].sort((a,b) => collator.compare(eligible.get(a),eligible.get(b)) || collator.compare(a,b))
      .map((studentId) => {
        const assignment = active.get(studentId);
        while (used.has(number)) number++;
        return { studentId, number: assignment?.number || number++, revision: assignment?.id || null, eligible: true,
          ...(byAccount ? {name:eligible.get(studentId), email:accounts.get(studentId)} : {}) };
      });
    for (const a of active.values()) if (!eligible.has(a.studentId)) students.push({ studentId:a.studentId,
      number:a.number, revision:a.id, eligible:false });
    return { students, history, editable: campaign.editable, status: campaign.display_status, title: campaign.title,
      ...(byAccount ? {byAccount:true} : {}) };
  });
}

async function prepare(deviceId) {
  questionnaires.ensureQuestionnairePilotAvailable();
  const code = randomBytes(6).toString('hex').toUpperCase();
  return database.transaction(async (client) => {
    await client.query('delete from unicornio_tablet_pairings where expires_at<=now()');
    await client.query(`insert into unicornio_tablet_pairings(device_id,code_hash,expires_at)
      values ($1,$2,now()+interval '10 minutes') on conflict (device_id) do update
      set code_hash=excluded.code_hash,expires_at=excluded.expires_at`, [deviceId,digest(code)]);
    // Consuming and renewing a code serialize on its pairing row.
    const linked = await client.query(`select 1 from unicornio_tablet_assignments
      where device_id=$1 and ended_at is null`, [deviceId]);
    if (linked.rowCount) {
      await client.query('delete from unicornio_tablet_pairings where device_id=$1', [deviceId]);
      return { linked:true };
    }
    return { code };
  });
}

async function pairingStatus(deviceId) {
  if (!deviceId) return 'NEW';
  const { rows: [r] } = await database.query(`select exists(select 1 from unicornio_tablet_assignments a
    join unicornio_questionnaire_campaigns c on c.id=a.campaign_id where a.device_id=$1 and a.ended_at is null and ${sessionOpen}) as linked,
    exists(select 1 from unicornio_tablet_pairings where device_id=$1 and expires_at>now()) as pending`, [deviceId]);
  return r.linked ? 'LINKED' : r.pending ? 'PENDING' : 'NEW';
}

async function assign(actor,id,input) {
  questionnaires.ensureQuestionnairePilotAvailable();
  return database.transaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(hashtext('enrollment'))");
    await client.query("select pg_advisory_xact_lock(hashtextextended('tablets:' || $1,0))",[id]);
    const campaign = await campaignForOwner(client,actor,id);
    const active = (await client.query(`select * from unicornio_tablet_assignments where campaign_id=$1 and student_id=$2
      and ended_at is null for update`, [id,input.studentId])).rows[0];
    if ((active?.id || null) !== input.revision) throw conflict();
    const releasing = input.number === undefined;
    if (!releasing) {
      if (!input.code && !active) throw new AppError('Introduce el código de conexión del dispositivo.',400);
      if (!input.code && active?.tablet_number === input.number) return { assigned:true };
      if (!(await participants(client,campaign,input.studentId)).some(available)) throw new AppError('El alumno ya no tiene una participación autorizada en esta sesión.',409);
      const busy = await client.query(`select 1 from unicornio_tablet_assignments where campaign_id=$1 and tablet_number=$2
        and student_id<>$3 and ended_at is null`, [id,input.number,input.studentId]);
      if (busy.rowCount) throw new AppError('Ese número ya está asignado en esta sesión.',409);
    }
    if (active) await client.query('update unicornio_tablet_assignments set ended_at=clock_timestamp() where id=$1',[active.id]);
    if (releasing) return { released: true };
    const device = input.code ? (await client.query(`delete from unicornio_tablet_pairings where code_hash=$1 and expires_at>clock_timestamp()
      returning device_id`,[digest(input.code)])).rows[0] : active;
    if (!device) throw new AppError('El código de conexión ha caducado o ya se ha utilizado.',409);
    await client.query(`insert into unicornio_tablet_assignments(id,campaign_id,student_id,tablet_number,device_id,professional_id,assigned_at)
      values ($1,$2,$3,$4,$5,$6,clock_timestamp())`, [randomUUID(),id,input.studentId,input.number,device.device_id,actor.id]);
    return { assigned: true };
  });
}

async function onDevice(deviceId, action, resource, body) {
  questionnaires.ensureQuestionnairePilotAvailable();
  if (!deviceId) throw unavailable();
  return database.transaction(async (client) => {
    const c = (await client.query(`select c.*,a.student_id from unicornio_tablet_assignments a
      join unicornio_questionnaire_campaigns c on c.id=a.campaign_id
      where a.device_id=$1 and a.ended_at is null and ${sessionOpen} for update of a`, [deviceId])).rows[0];
    if (!c) throw unavailable();
    let internalId = c.student_id;
    if (env.appProfile === 'production') {
      const identity = (await client.query("select id from unicornio_users where $1 in (legacy_id,public_id::text) and status='ACTIVE' and role='STUDENT'", [c.student_id])).rows[0];
      if (!identity) throw unavailable();
      internalId = identity.id;
    }
    return database.withClassroomStudent(client,internalId,c.student_id,async () => {
      const rows = await participants(client,c,c.student_id);
      if (!rows.length) throw unavailable();
      if (action === 'status') {
        const assignments = rows.filter(available).map((p) => ({ id:p.id, title:p.short_title, status:p.status,
          campaignStatus:c.status, liveExpiresAt:c.live_expires_at }));
        const help = rows.filter((p) => p.status==='HELP_REQUESTED').map((p) => ({id:p.id,received:Boolean(p.help_received_at)}));
        return { state: c.status !== 'LIVE' ? 'WAITING' : assignments.length ? 'READY' : help.length ? 'HELP' : 'FINISHED', assignments, help };
      }
      if (c.status !== 'LIVE') throw unavailable();
      const user = { id:c.student_id, role:'STUDENT' };
      // Membership was checked against the live organization above. The runner needs only this group.
      const collections = { userGroupAssignments:[{ userId:user.id, groupId:c.group_id, isActive:true }] };
      return database.runWithReadCollections(collections, async () => {
        const ids = rows.map((p) => p.id);
        if (action === 'audio') return readAudio(resource,user,ids);
        if (action === 'start') {
          if (!rows.some((p) => p.id === resource && available(p))) throw unavailable();
          return questionnaires.startAttempt(resource,user);
        }
        if (!(await client.query('select 1 from unicornio_questionnaire_attempts where id=$1 and participant_id=any($2::text[])',
          [resource,ids])).rowCount) throw unavailable();
        if (action === 'answers') return questionnaires.saveAnswer(resource,body,user);
        if (action === 'help') return questionnaires.requestHelp(resource,user);
        if (action === 'submit') return questionnaires.submitAttempt(resource,user);
        throw unavailable();
      });
    });
  });
}

module.exports = { sessions,plan,prepare,pairingStatus,assign,onDevice };
