const { z } = require('zod');

const text = (max) => z.string().trim().min(1).max(max);
const categorySchema = z.object({ name: text(120) }).strict();
const categoryStatusSchema = z.object({ archived: z.boolean() }).strict();
const optionSchema = z.object({
  value: z.string().regex(/^[A-Z][A-Z0-9_]{0,31}$/),
  label: text(120),
  points: z.number().int().min(-100).max(100),
  alert: z.enum(['ORANGE', 'RED']).nullable(),
}).strict();
const questionFields = {
  revision: z.number().int().nonnegative(),
  category: text(120).optional(),
  categoryId: z.uuid().optional(),
  stage: z.enum(['PRIMARY', 'SECONDARY', 'BOTH']).optional(),
  ageMin: z.number().int().min(9).max(18),
  ageMax: z.number().int().min(9).max(18),
  audio: z.union([z.literal('keep'), z.null(), z.object({ base64: text(5592408) }).strict()]),
};
function questionWith(prompt, option) {
  return z.object({ ...questionFields, text: prompt, options: z.array(option).min(2).max(10) }).strict()
    .refine((q) => Boolean(q.categoryId || q.category), 'Selecciona una categoría.')
    .refine((q) => q.ageMin <= q.ageMax, 'Comprueba la franja de edad.')
    .refine((q) => new Set(q.options.map((o) => o.value)).size === q.options.length
      && new Set(q.options.map((o) => o.label.toLocaleLowerCase('es'))).size === q.options.length,
    'Cada opción debe ser distinta.');
}
const questionSchema = questionWith(text(800).refine((value) => /^Durante los dos últimos meses[, …].*\S$/u.test(value)
  && value.slice('Durante los dos últimos meses'.length).replace(/^[\s,…]+/u, '').length > 0,
'El enunciado debe empezar con «Durante los dos últimos meses» y contener una pregunta.'), optionSchema);
const generalQuestionSchema = questionWith(text(800), optionSchema.extend({ points: z.null() }));
const itemSchema = z.object({ id: text(100), revision: z.number().int().positive() }).strict();
const processSchema = z.object({
  title: text(120),
  academicYearId: text(100),
  term: z.number().int().min(1).max(3),
  items: z.array(itemSchema).max(100),
  revision: z.number().int().nonnegative(),
}).strict().refine((p) => new Set(p.items.map((q) => q.id)).size === p.items.length,
  'Una pregunta solo puede aparecer una vez.');
const publishSchema = z.object({ revision: z.number().int().positive(), approved: z.literal(true) }).strict();
module.exports = { questionSchema, generalQuestionSchema, processSchema, publishSchema, categorySchema, categoryStatusSchema };
