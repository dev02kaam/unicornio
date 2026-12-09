const express = require('express');
const { locationSchema, transferSchema } = require('../schemas/territory.schemas');
const { authMiddleware } = require('../middlewares/auth.middleware');
const { requireRole } = require('../middlewares/role.middleware');
const { validateRequest } = require('../middlewares/schema.middleware');
const { sendSuccess } = require('../utils/response');
const service = require('../services/territory.service');

const territoryRouter = express.Router();
const manage = requireRole(['SCHOOL', 'ADMIN']);
function respond(fn, status = 200) {
  return async (req, res, next) => {
    try { return sendSuccess(res, await fn(req), 'OK', status); } catch (error) { return next(error); }
  };
}
territoryRouter.use(authMiddleware, requireRole(['ADMIN', 'SCHOOL', 'TEACHER', 'PROFESSIONAL']));
territoryRouter.get('/', respond((req) => service.directory(req.user)));
territoryRouter.put('/centers/:id/location', requireRole('ADMIN'), validateRequest({ body: locationSchema }),
  respond((req) => service.setLocation(req.params.id, req.body)));
territoryRouter.get('/groups/:id/students', respond((req) => service.roster(req.user, req.params.id)));
territoryRouter.get('/students/:id', manage, respond((req) => service.student(req.user, req.params.id)));
territoryRouter.post('/students/:id/transfers', manage, validateRequest({ body: transferSchema }),
  respond((req) => service.transfer(req.user, req.params.id, req.body), 201));
module.exports = { territoryRouter };
