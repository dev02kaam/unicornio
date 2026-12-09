const { z } = require('zod');

const studentId = z.string().min(1).max(128);
const assignmentSchema = z.object({
  studentId,
  revision: z.uuid().nullable(),
  number: z.number().int().min(1).max(9999),
  code: z.string().regex(/^[A-F0-9]{12}$/).optional(),
}).strict();
const releaseSchema = z.object({ studentId, revision: z.uuid() }).strict();

module.exports = { assignmentSchema, releaseSchema };
