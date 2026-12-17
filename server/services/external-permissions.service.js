const { randomUUID } = require('node:crypto');
const { AppError } = require('../utils/errors');

const key = (student, center) => JSON.stringify([student,center]);
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Madrid'}).format(new Date());
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const stamp = Date.parse(value + 'T12:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value && value <= today();
}

function permissionChange(current, next, manual = false) {
  if (!next.status) return false;
  if (!['ACCEPTED','REVOKED'].includes(next.status) || !validDate(next.date) || !next.evidence?.trim() || next.evidence.length > 240) {
    throw new AppError('Indica el estado, una fecha válida y la referencia de la evidencia externa.',400);
  }
  if (current?.status === next.status && current.date === next.date && current.evidence === next.evidence && current.source === (next.source || 'Centro')) return false;
  if (current && next.date < current.date) throw new AppError('La fecha es anterior al último cambio de autorización.',409);
  if (current?.status === 'REVOKED' && next.status === 'ACCEPTED'
      && (!manual || current.evidence === next.evidence)) throw new AppError('La autorización está revocada. Registra manualmente la nueva evidencia para reactivarla.',409);
  return true;
}

async function recordPermission(client, actor, student, center, next) {
  const revision = randomUUID();
  const values = [student,center,next.status,next.date,next.evidence,revision,next.source || 'Centro'];
  await client.query(`insert into unicornio_external_permissions(student_id,center_id,status,effective_date,evidence,revision,source)
    values ($1,$2,$3,$4,$5,$6,$7) on conflict(student_id,center_id) do update set status=excluded.status,
    effective_date=excluded.effective_date,evidence=excluded.evidence,revision=excluded.revision,source=excluded.source`, values);
  await client.query(`insert into unicornio_external_permission_history(student_id,center_id,status,effective_date,evidence,revision,source,actor_id)
    values ($1,$2,$3,$4,$5,$6,$7,$8)`, [...values,actor.id]);
  // Existing campaigns may store legacy identifiers even when the operator sees public IDs.
  const {rows:[ids]} = await client.query(`select coalesce((select legacy_id from unicornio_users where public_id::text=$1),$1) as student,
    coalesce((select legacy_id from unicornio_centers where public_id::text=$2),$2) as center`,[student,center]);
  if (next.status === 'REVOKED') await client.query(`update unicornio_tablet_assignments a set ended_at=clock_timestamp()
    from unicornio_questionnaire_campaigns c where c.id=a.campaign_id and c.center_id=$2 and a.student_id=$1
      and a.ended_at is null and c.status in ('LIVE','READY','CONSENT_PENDING')`,[ids.student,ids.center]);
  await client.query(`update unicornio_questionnaire_participants p set ineligible_reason=null,updated_at=now(),status=case
    when $3='REVOKED' then 'CANCELLED' when exists(select 1 from unicornio_questionnaire_attempts a
      where a.participant_id=p.id and a.status='IN_PROGRESS') then 'IN_PROGRESS' else 'AVAILABLE' end
    from unicornio_questionnaire_campaigns c where c.id=p.campaign_id and c.center_id=$2 and p.student_id=$1
      and c.status in ('READY','LIVE','CONSENT_PENDING') and p.status not in ('SUBMITTED','HELP_REQUESTED')
      and p.questionnaire_version_id is not null and (p.ineligible_reason is null or p.ineligible_reason='NO_LINKED_FAMILY')`,
  [ids.student,ids.center,next.status]);
  await client.query(`update unicornio_questionnaire_campaigns c set status=case when exists(select 1 from
    unicornio_questionnaire_participants p where p.campaign_id=c.id and p.status='AVAILABLE') then 'READY' else 'CONSENT_PENDING' end
    where c.center_id=$2 and c.status in ('READY','CONSENT_PENDING') and exists(select 1 from unicornio_questionnaire_participants p
    where p.campaign_id=c.id and p.student_id=$1)`,[ids.student,ids.center]);
  return revision;
}

module.exports = { key, today, validDate, permissionChange, recordPermission };
