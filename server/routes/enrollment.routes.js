const express = require('express');
const { batch, confirmation, permission, demoConfirmation, demoScenario } = require('../schemas/enrollment.schemas');
const { paramsSchema, emptyQuerySchema } = require('../schemas/common.schemas');
const { authMiddleware } = require('../middlewares/auth.middleware');
const { requireRole } = require('../middlewares/role.middleware');
const { validateRequest } = require('../middlewares/schema.middleware');
const { sendSuccess } = require('../utils/response');
const service = require('../services/enrollment.service');

const enrollmentRouter = express.Router();
function reply(fn) {
  return async (req,res,next) => {
    try { return sendSuccess(res,await fn(req),'OK'); } catch (e) { return next(e); }
  };
}
enrollmentRouter.use(authMiddleware);
enrollmentRouter.get('/family/evaluation-permissions', requireRole(['FAMILY']),
  validateRequest({query:emptyQuerySchema}), reply((req) => service.familyEvaluationPermissions(req.user)));
enrollmentRouter.get('/students/:id/evaluation-permission', requireRole(['FAMILY']),
  validateRequest({params:paramsSchema('id'), query:emptyQuerySchema}),
  reply((req) => service.familyEvaluationPermission(req.user,req.params.id)));
enrollmentRouter.use(requireRole(['ADMIN','PROFESSIONAL']));
enrollmentRouter.get('/options',reply((req) => service.options(req.user)));
enrollmentRouter.get('/demo/preview',validateRequest({query:emptyQuerySchema}),reply((req) => service.importExample(req.user)));
enrollmentRouter.post('/demo/confirm',validateRequest({body:demoConfirmation}),
  reply((req) => service.importExample(req.user,req.body.token)));
enrollmentRouter.post('/demo/credentials',validateRequest({body:demoScenario}),
  reply((req) => service.exampleCredentials(req.user,req.body.scenarioId)));
enrollmentRouter.post('/demo/reset',validateRequest({body:demoScenario}),
  reply((req) => service.resetExample(req.user,req.body.scenarioId)));
enrollmentRouter.get('/groups/:id',reply((req) => service.roster(req.user,req.params.id)));
enrollmentRouter.get('/groups/:id/students/:student/history',reply((req) => service.permissionHistory(req.user,req.params.id,req.params.student)));
enrollmentRouter.put('/permission',validateRequest({body:permission}),reply((req) => service.updatePermission(req.user,req.body)));
for (const confirm of [false,true]) {
  enrollmentRouter.post(confirm ? '/confirm' : '/preview',
    express.json({limit:'640kb',type:'application/vnd.unicornio.enrollment+json'}),
    validateRequest({body:confirm ? confirmation : batch}),
    reply((req) => service.importCsv(req.user,req.body,confirm)));
}
module.exports = { enrollmentRouter };
