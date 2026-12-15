const express = require('express');
const { z } = require('zod');
const { requireRole } = require('../middlewares/role.middleware');
const { validateRequest } = require('../middlewares/schema.middleware');
const { questionnaireContextMiddleware } = require('../middlewares/questionnaire-context.middleware');
const { ensureQuestionnairePilotAvailable } = require('../services/questionnaires.service');
const design = require('../services/evaluation-design.service');
const quarterly = require('../services/quarterly-reports.service');
const { questionSchema, generalQuestionSchema, processSchema, publishSchema, categorySchema, categoryStatusSchema } = require('../schemas/evaluation-design.schemas');
const { isGeneralQuestionId } = require('../data/questionnaires/general');
const { sendSuccess } = require('../utils/response');
const { sendAudio } = require('../utils/send-audio');

const router = express.Router();
const professional = requireRole('PROFESSIONAL');
const processParams = z.object({ id: z.uuid() });
const questionParams = z.object({ id: z.string().min(1).max(100) });
const questionBody = express.json({ type: 'application/vnd.unicornio.question+json', limit: '6mb' });
function respond(action, status = 200) {
  return async (req, res, next) => {
    try { return sendSuccess(res, await action(req), 'OK', status); } catch (error) { return next(error); }
  };
}
router.use((_req, _res, next) => { ensureQuestionnairePilotAvailable(); next(); });
router.get('/audio/:id', requireRole(['PROFESSIONAL', 'STUDENT']),
  validateRequest({ params: z.object({ id: z.string().regex(/^[a-f0-9]{64}$/) }) }),
  async (req, res, next) => {
    try {
      return sendAudio(req, res, await design.readAudio(req.params.id, req.user));
    } catch (error) { next(error); }
  });
router.get('/questions/:id', professional, validateRequest({ params: questionParams }),
  respond((req) => design.questionHistory(req.params.id)));
router.get('/workspace', professional,
  validateRequest({ query: z.object({ view: z.enum(['bank', 'processes']).optional() }) }),
  (req, res, next) => req.query.view ? next() : questionnaireContextMiddleware(req, res, next),
  respond((req) => design.workspace(req.user.id, req.query.view)));
router.use(questionnaireContextMiddleware);
router.get('/reports/options', professional, respond((req) => quarterly.options(req.user.id)));
router.get('/reports/quarterly', professional, validateRequest({ query: z.object({ year: z.uuid(),
  scope: z.string().min(1).max(255).default('all') }).strict() }),
respond((req) => quarterly.aggregate(req.user.id, req.query.year, req.query.scope)));
router.get('/reports/alerts/:id', professional, validateRequest({ params: questionParams }),
  respond((req) => quarterly.individual(req.user.id, req.params.id)));
router.post('/categories', professional, validateRequest({ body: categorySchema }),
  respond((req) => design.createCategory(req.body.name), 201));
router.put('/categories/:id', professional, validateRequest({ params: processParams, body: categoryStatusSchema }),
  respond((req) => design.setCategoryArchived(req.params.id, req.body.archived)));
router.post('/questions', professional, questionBody, validateRequest({ body: questionSchema }),
  respond((req) => design.saveQuestion(null, req.body), 201));
router.put('/questions/:id', professional, questionBody, (req, res, next) => validateRequest({
  params: questionParams, body: isGeneralQuestionId(req.params.id) ? generalQuestionSchema : questionSchema,
})(req, res, next),
  respond((req) => design.saveQuestion(req.params.id, req.body)));
router.post('/processes', professional, validateRequest({ body: processSchema }),
  respond((req) => design.saveProcess(null, req.body, req.user.id), 201));
router.put('/processes/:id', professional, validateRequest({ params: processParams, body: processSchema }),
  respond((req) => design.saveProcess(req.params.id, req.body, req.user.id)));
router.post('/processes/:id/publish', professional, validateRequest({ params: processParams, body: publishSchema }),
  respond((req) => design.publishProcess(req.params.id, req.body, req.user.id)));
module.exports = { evaluationDesignRouter: router };
