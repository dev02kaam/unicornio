const { randomInt } = require('node:crypto');
const { env } = require('../config/env');
const { AppError } = require('../utils/errors');
const { hashPassword } = require('./password.service');
const { encryptQuestionnairePayload, decryptQuestionnairePayload,
  getQuestionnaireKeyProvider } = require('./questionnaire-crypto.service');

const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
const sheetName = (id) => 'demo-student-access:' + id;
const context = (id) => ({table:'unicornio_collections',recordId:sheetName(id),field:'demo-student-access'});

function password() {
  const block = () => Array.from({length:4}, () => alphabet[randomInt(alphabet.length)]).join('');
  return [block(),block(),block()].join('-');
}

// Solo las claves iniciales de alumnos ficticios se pueden volver a descargar.
// El listado cifrado queda separado de las fichas y de los datos de inicio de sesión.
async function provision(client, patch, scenarioId, students, users, { importing = false } = {}) {
  if (env.appProfile !== 'demo' || env.realDataPilotEnabled) throw new AppError('Demostración no disponible.',404);
  try {
    getQuestionnaireKeyProvider();
  } catch {
    // Conservar la importación normal si aún no se han configurado los cuestionarios.
    if (importing) return;
    throw new AppError('Configura la clave de cifrado de la demo para preparar los accesos.',503);
  }
  const { rows } = await client.query('select data from unicornio_collections where name=$1',[sheetName(scenarioId)]);
  if (rows.length) return decryptQuestionnairePayload(rows[0].data,context(scenarioId));

  const candidates = students.filter((s) => s.demoEnrollmentId === scenarioId && s.role === 'STUDENT'
    && s.isActive && !s.passwordHash && s.email === s.id+'@alumnado.invalid');
  const records = await client.query('select student_id,reference from unicornio_enrollment_references where student_id=any($1::text[])',
    [candidates.map((s) => s.id)]);
  const references = new Map(records.rows.map((r) => [r.student_id,r.reference]));
  const taken = new Set(users.map((u) => u.email.toLowerCase()));
  const accounts = candidates.map((s) => {
    const ref = references.get(s.id);
    if (!/^demo-[123]-(0[1-9]|1\d|2[0-5])$/.test(ref)) throw new AppError('Revisa las referencias del alumnado de ejemplo.',409);
    const email = 'a' + ref.slice(5).replace('-','') + '@aula.test';
    if (taken.has(email)) throw new AppError('El correo de un alumno de ejemplo ya está en uso.',409);
    taken.add(email);
    return {id:s.id, email, password:password(), version:s.sessionVersion || 1};
  });
  // Limitar las operaciones Argon2 simultáneas durante la carga de todo el centro.
  for (let i=0; i<accounts.length; i+=3) {
    await Promise.all(accounts.slice(i,i+3).map(async (account) => {
      const passwordHash = await hashPassword(account.password);
      patch('users',{id:account.id,email:account.email,passwordHash,updatedAt:new Date().toISOString()});
    }));
  }
  const sealed = encryptQuestionnairePayload(accounts,context(scenarioId));
  await client.query('insert into unicornio_collections(name,data) values($1,$2::jsonb)',[sheetName(scenarioId),sealed]);
  return accounts;
}

async function removeSheet(client,scenarioId) {
  await client.query('delete from unicornio_collections where name=$1',[sheetName(scenarioId)]);
}

module.exports = {provision,removeSheet};
