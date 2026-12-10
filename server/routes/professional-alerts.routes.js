const express = require('express');
const { authMiddleware } = require('../middlewares/auth.middleware');
const { requireRole } = require('../middlewares/role.middleware');
const { database } = require('../config/database');
const { env } = require('../config/env');
const { ensureQuestionnairePilotAvailable, professionalGroupIds } = require('../services/questionnaires.service');
const { sendSuccess } = require('../utils/response');

const professionalAlertsRouter = express.Router();
professionalAlertsRouter.get('/',authMiddleware,requireRole('PROFESSIONAL'),async (req,res,next) => {
  try {
    ensureQuestionnairePilotAvailable();
    const pending = await database.transaction(async (client) => {
      let owner, groups;
      if (env.appProfile === 'demo') {
        owner = req.user.id;
        groups = professionalGroupIds(owner);
      } else {
        const {rows} = await client.query(`select coalesce(u.legacy_id,u.public_id::text) as owner,
          coalesce(g.legacy_id,g.public_id::text) as group_id from unicornio_users u
          join unicornio_group_assignments m on m.user_id=u.id and m.role='PROFESSIONAL'
          join unicornio_groups g on g.id=m.group_id and g.status='ACTIVE'
          where u.id=$1 and u.role='PROFESSIONAL' and u.status='ACTIVE' and m.active_from<=now()
          and (m.active_until is null or m.active_until>now())`,[req.auth.sub]);
        if (!rows.length) return null;
        owner = rows[0].owner;
        groups = rows.map((r) => r.group_id);
        await client.query("select set_config('app.legacy_user_id',$1,true)",[owner]);
      }
      const {rows} = await client.query(`select a.id,a.campaign_id as "campaignId",a.type,
        coalesce(a.transferred_at,a.created_at)::text as receipt, count(*) over()::int as total
        from unicornio_questionnaire_alerts a join unicornio_questionnaire_campaigns c on c.id=a.campaign_id
        where coalesce(a.owner_professional_legacy_id,c.created_by_user_id)=$1 and c.group_id=any($2::text[])
          and a.status in ('OPEN','TRANSFERRED')
        order by case when a.severity='RED' then 0 when a.type='MANUAL_HELP' then 1 when a.severity='ORANGE' then 2 else 3 end,
          coalesce(a.transferred_at,a.created_at),a.id limit 1`,[owner,groups]);
      return rows[0] || null;
    });
    return sendSuccess(res,{pending},'OK');
  } catch (error) { return next(error); }
});
module.exports = { professionalAlertsRouter };
