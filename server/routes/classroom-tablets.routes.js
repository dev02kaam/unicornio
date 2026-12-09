const express = require('express');
const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { authMiddleware } = require('../middlewares/auth.middleware');
const { requireRole } = require('../middlewares/role.middleware');
const { validateRequest } = require('../middlewares/schema.middleware');
const { questionnaireContextMiddleware, questionnaireParamsMiddleware } = require('../middlewares/questionnaire-context.middleware');
const { tabletPreparationLimiter } = require('../middlewares/rateLimit.middleware');
const { emptyBodySchema, answerBodySchema } = require('../schemas/questionnaires.schemas');
const { assignmentSchema, releaseSchema } = require('../schemas/classroom-tablets.schemas');
const { sendSuccess } = require('../utils/response');
const { sendAudio } = require('../utils/send-audio');
const service = require('../services/classroom-tablets.service');

const staffTabletsRouter = express.Router();
const classroomRouter = express.Router();
function respond(fn,status = 200) {
  return async (req,res,next) => {
    try { return sendSuccess(res,await fn(req),'OK',status); } catch (error) { return next(error); }
  };
}
staffTabletsRouter.use(authMiddleware,requireRole('PROFESSIONAL'),questionnaireContextMiddleware);
staffTabletsRouter.get('/grupos/:id/sesiones',questionnaireParamsMiddleware,respond((req) => service.sessions(req.user,req.params.id)));
staffTabletsRouter.get('/sesiones/:id',respond((req) => service.plan(req.user,req.params.id)));
staffTabletsRouter.put('/sesiones/:id/asignacion',validateRequest({ body:assignmentSchema }),
  respond((req) => service.assign(req.user,req.params.id,req.body)));
staffTabletsRouter.delete('/sesiones/:id/asignacion',validateRequest({ body:releaseSchema }),
  respond((req) => service.assign(req.user,req.params.id,req.body)));

const device = (req) => req.session.userId ? null : req.session.classroomDevice;
classroomRouter.get('/conexion',respond(async (req) => ({ state:await service.pairingStatus(device(req)) })));
classroomRouter.post('/preparar',tabletPreparationLimiter,validateRequest({ body:emptyBodySchema }),respond(async (req) => {
  const previous = device(req);
  const status = await service.pairingStatus(previous);
  if (status === 'LINKED') return { linked:true };
  await new Promise((resolve,reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
  req.session.createdAt = Date.now();
  req.session.classroomDevice = status === 'PENDING' ? previous : randomUUID();
  const result = await service.prepare(req.session.classroomDevice);
  await new Promise((resolve,reject) => req.session.save((error) => error ? reject(error) : resolve()));
  return result;
}));
classroomRouter.get('/estado',respond((req) => service.onDevice(device(req),'status')));
classroomRouter.post('/questionnaire-participants/:id/attempts',validateRequest({body:emptyBodySchema}),
  respond((req) => service.onDevice(device(req),'start',req.params.id),201));
for (const action of ['answers','submit','help']) {
  const method = action === 'answers' ? 'put' : 'post';
  classroomRouter[method]('/questionnaire-attempts/:id/' + action,validateRequest({body:action === 'answers' ? answerBodySchema : emptyBodySchema}),
    respond((req) => service.onDevice(device(req),action,req.params.id,req.body)));
}
classroomRouter.get('/audio/:id',validateRequest({params:z.object({id:z.string().regex(/^[a-f0-9]{64}$/)})}),
  async (req,res,next) => {
    try { return sendAudio(req,res,await service.onDevice(device(req),'audio',req.params.id)); } catch (error) { return next(error); }
  });
module.exports = { staffTabletsRouter,classroomRouter };
