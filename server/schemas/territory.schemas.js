const { z } = require('zod');

const identifier = z.string().min(1).max(128);
const place = z.string().trim().max(120);
const locationSchema = z.object({ country: place, region: place, province: place, city: place }).strict();
const transferSchema = z.object({ requestId: z.uuid(), revision: z.uuid().nullable(), date: z.iso.date(),
  centerId: identifier, groupId: identifier, originCenter: identifier.nullable(), originGroup: identifier.nullable() }).strict();

module.exports = { locationSchema, transferSchema };
