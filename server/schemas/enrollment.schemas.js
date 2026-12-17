const { z } = require('zod');

const id = z.string().min(1).max(128);
const batch = z.object({csv:z.string().min(1).max(512000),groupId:id.nullable()}).strict();
const demoConfirmation = z.object({token:z.string().regex(/^[0-9a-f]{64}$/)}).strict();
const confirmation = batch.extend(demoConfirmation.shape);
const demoScenario = z.object({scenarioId:z.uuid()}).strict();
const permission = z.object({
  groupId:id, studentId:id, status:z.enum(['ACCEPTED','REVOKED']), date:z.string().max(10),
  evidence:z.string().trim().min(1).max(240), source:z.string().trim().max(120).optional(), revision:z.uuid().nullable(),
}).strict();
module.exports = { batch, confirmation, permission, demoConfirmation, demoScenario };
