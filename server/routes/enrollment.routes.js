const express = require('express');
const { batch, confirmation, permission } = require('../schemas/enrollment.schemas');
const { authMiddleware } = require('../middlewares/auth.middleware');
const { requireRole } = require('../middlewares/role.middleware');
const { validateRequest } = require('../middlewares/schema.middleware');
const { sendSuccess } = require('../utils/response');
const service = require('../services/enrollment.service');

const enrollmentRouter = express.Router();
enrollmentRouter.use(authMiddleware,requireRole(['ADMIN','PROFESSIONAL']));
function reply(fn) {
  return async (req,res,next) => {
    try { return sendSuccess(res,await fn(req),'OK'); } catch (e) { return next(e); }
  };
}
enrollmentRouter.get('/options',reply((req) => service.options(req.user)));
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
