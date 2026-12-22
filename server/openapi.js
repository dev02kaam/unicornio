const { z } = require('zod');
const {
  loginBodySchema,
  registerBodySchema,
  changePasswordBodySchema,
  oidcCallbackSchema,
} = require('./schemas/auth.schemas');
const {
  invitationCreateBodySchema,
  invitationAcceptBodySchema,
  activationBodySchema,
} = require('./schemas/invitations.schemas');
const {
  campaignCreateBodySchema,
  answerBodySchema,
  alertResolutionBodySchema,
  acknowledgeBodySchema,
  alertTransferBodySchema,
} = require('./schemas/questionnaires.schemas');
const { ownProfileBodySchema } = require('./schemas/users.schemas');
const { locationSchema, transferSchema } = require('./schemas/territory.schemas');
const { assignmentSchema, releaseSchema } = require('./schemas/classroom-tablets.schemas');
const enrollment = require('./schemas/enrollment.schemas');
const { questionSchema, generalQuestionSchema, processSchema, publishSchema, categorySchema, categoryStatusSchema } = require('./schemas/evaluation-design.schemas');

function jsonSchema(schema) {
  const result = z.toJSONSchema(schema, {
    target: 'draft-7',
    io: 'input',
    unrepresentable: 'any',
  });
  delete result.$schema;
  return result;
}

function requestBody(schema, mediaType = 'application/json') {
  return {
    required: true,
    content: { [mediaType]: { schema: { $ref: `#/components/schemas/${schema}` } } },
  };
}

const schemas = {
  EnrollmentPreview: enrollment.batch,
  EnrollmentConfirmation: enrollment.confirmation,
  ExternalPermission: enrollment.permission,
  Login: loginBodySchema,
  Register: registerBodySchema,
  ChangePassword: changePasswordBodySchema,
  OidcCallback: oidcCallbackSchema,
  InvitationCreate: invitationCreateBodySchema,
  InvitationAccept: invitationAcceptBodySchema,
  Activation: activationBodySchema,
  CampaignCreate: campaignCreateBodySchema,
  Answer: answerBodySchema,
  AlertReceipt: acknowledgeBodySchema,
  AlertResolution: alertResolutionBodySchema,
  AlertTransfer: alertTransferBodySchema,
  OwnProfile: ownProfileBodySchema,
  CenterLocation: locationSchema,
  StudentTransfer: transferSchema,
  TabletAssignment: assignmentSchema,
  TabletRelease: releaseSchema,
  QuestionCategory: categorySchema,
  CategoryStatus: categoryStatusSchema,
  BankQuestion: questionSchema,
  BankQuestionEdit: z.union([questionSchema, generalQuestionSchema]),
  EvaluationProcess: processSchema,
  ApproveProcess: publishSchema,
};

function designWrite(summary, schema, status, mediaType) {
  return { summary, security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody(schema, mediaType),
    responses: { [status]: { description: 'Versión guardada' }, 409: { description: 'Conflicto de versión' } } };
}
const designId = [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }];

const openApiDocument = Object.freeze({
  openapi: '3.1.0',
  info: { title: 'Proyecto Unicornio API', version: '0.2.0' },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: {
      cookieSession: { type: 'apiKey', in: 'cookie', name: '__Host-unicornio_session' },
      csrfToken: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
    },
    schemas: Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, jsonSchema(schema)])),
  },
  paths: {
    '/enrollment/family/evaluation-permissions': { get: { security:[{cookieSession:[]}],
      summary:'Consultar las autorizaciones externas de todos los hijos vinculados',
      responses:{200:{description:'Identificador de alumno, nombre de centro actual, estado y fecha por cada hijo'},
        403:{description:'Requiere cuenta familiar'}} } },
    '/enrollment/students/{id}/evaluation-permission': { parameters:designId, get: { security:[{cookieSession:[]}],
      summary:'Consultar la autorización externa de un hijo en su centro actual',
      responses:{200:{description:'Nombre del centro, estado y fecha efectiva'},403:{description:'Requiere cuenta familiar'},
        404:{description:'Alumno no disponible para esta cuenta'}} } },
    '/enrollment/options': { get: { security: [{ cookieSession: [] }], responses: {200: {description:'Columnas de la plantilla y grupos autorizados'}} } },
    '/enrollment/groups/{id}': { parameters:designId, get: {security:[{cookieSession:[]}],responses:{200:{description:'ID y autorización general del alumnado del grupo'}}} },
    '/enrollment/groups/{id}/students/{student}/history': { parameters:[...designId,{name:'student',in:'path',required:true,schema:{type:'string'}}],
      get:{security:[{cookieSession:[]}],responses:{200:{description:'Registro de autorizaciones y retiradas del alumno en este centro'}}} },
    '/enrollment/preview': { post: { security:[{cookieSession:[],csrfToken:[]}],requestBody:requestBody('EnrollmentPreview','application/vnd.unicornio.enrollment+json'),
      responses:{200:{description:'Cambios propuestos y errores por fila'}} } },
    '/enrollment/confirm': { post: { security:[{cookieSession:[],csrfToken:[]}],requestBody:requestBody('EnrollmentConfirmation','application/vnd.unicornio.enrollment+json'),
      responses:{200:{description:'Carga confirmada'},409:{description:'La vista previa ha cambiado'}} } },
    '/enrollment/permission': { put: {security:[{cookieSession:[],csrfToken:[]}],requestBody:requestBody('ExternalPermission'),
      responses:{200:{description:'Autorización externa registrada'},409:{description:'Estado o fecha en conflicto'}} } },
    '/tabletas/grupos/{id}/sesiones': { parameters: designId, get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Sesiones del profesional en el grupo' } } } },
    '/tabletas/sesiones/{id}': { parameters: designId, get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Propuesta de reparto e historial por ID y número de tableta' } } } },
    '/tabletas/sesiones/{id}/asignacion': { parameters: designId,
      put: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('TabletAssignment'),
        responses: { 200: { description: 'Dispositivo vinculado o número actualizado' }, 409: { description: 'Revisa el código, el número y la asignación actual' } } },
      delete: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('TabletRelease'),
        responses: { 200: { description: 'Dispositivo liberado' }, 409: { description: 'El reparto ha cambiado' } } } },
    '/aula/preparar': { post: { security: [{ cookieSession: [], csrfToken: [] }],
      responses: { 200: { description: 'Código de conexión temporal o dispositivo ya vinculado' } } } },
    '/aula/conexion': { get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Estado de la vinculación del navegador' } } } },
    '/aula/estado': { get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Estado de la evaluación en el dispositivo' }, 403: { description: 'Dispositivo sin participación autorizada' } } } },
    '/aula/questionnaire-participants/{id}/attempts': { parameters: designId, post: { security: [{ cookieSession: [], csrfToken: [] }],
      responses: { 201: { description: 'Intento iniciado o recuperado con sus respuestas guardadas' } } } },
    '/aula/questionnaire-attempts/{id}/answers': { parameters: designId, put: { security: [{ cookieSession: [], csrfToken: [] }],
      requestBody: requestBody('Answer'), responses: { 200: { description: 'Respuesta guardada' } } } },
    '/aula/questionnaire-attempts/{id}/submit': { parameters: designId, post: { security: [{ cookieSession: [], csrfToken: [] }],
      responses: { 200: { description: 'Evaluación entregada' } } } },
    '/aula/questionnaire-attempts/{id}/help': { parameters: designId, post: { security: [{ cookieSession: [], csrfToken: [] }],
      responses: { 200: { description: 'Petición de ayuda registrada' } } } },
    '/aula/audio/{id}': { parameters: designId, get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Audio de la evaluación asignada' }, 206: { description: 'Fragmento de audio' } } } },
    '/territory': { get: { security: [{ cookieSession: [] }], responses: { 200: { description: 'Centros y grupos del territorio autorizado' } } } },
    '/territory/groups/{id}/students': { parameters: designId, get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'IDs y estados de permisos del alumnado del grupo autorizado' } } } },
    '/territory/students/{id}': { parameters: designId, get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Asignación actual e historial de traslados visible' } } } },
    '/territory/centers/{id}/location': { parameters: designId, put: { security: [{ cookieSession: [], csrfToken: [] }],
      requestBody: requestBody('CenterLocation'), responses: { 200: { description: 'Ubicación guardada' } } } },
    '/territory/students/{id}/transfers': { parameters: designId, post: { security: [{ cookieSession: [], csrfToken: [] }],
      requestBody: requestBody('StudentTransfer'), responses: { 201: { description: 'Traslado registrado' },
        409: { description: 'La asignación o el historial ha cambiado' } } } },
    '/evaluation-design/reports/options': { get: { security: [{ cookieSession: [] }], responses: { 200: { description: 'Cursos y ámbitos territoriales asignados' } } } },
    '/evaluation-design/reports/quarterly': { get: { security: [{ cookieSession: [] }], parameters: [
      { name: 'year', in: 'query', required: true, schema: { type: 'string', format: 'uuid' } },
      { name: 'scope', in: 'query', schema: { type: 'string', default: 'all' } },
    ], responses: { 200: { description: 'Comparación trimestral agregada con protección de grupos pequeños' } } } },
    '/evaluation-design/reports/alerts/{id}': { parameters: designId, get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Consulta trimestral individual auditada' }, 404: { description: 'Alerta no disponible' } } } },
    '/questionnaire-definitions': { get: { security:[{cookieSession:[]}],
      parameters:[{ name:'view', in:'query', schema:{ type:'string', enum:['summary'] },
        description:'Solicita solo los datos del selector de campañas, sin preguntas ni grabaciones' }],
      responses:{200:{description:'Familias y definiciones de cuestionarios disponibles'}} } },
    '/evaluation-design/workspace': { get: { summary: 'Banco y procesos del espacio profesional', security: [{ cookieSession: [] }],
      parameters:[{ name:'view', in:'query', schema:{ type:'string', enum:['bank','processes'] },
        description:'bank resume las últimas revisiones. processes incluye los procesos y sus revisiones fijadas. Omitir para obtener el historial completo.' }],
      responses: { 200: { description: 'Preguntas versionadas, categorías, cursos y procesos disponibles' } } } },
    '/evaluation-design/categories': { post: designWrite('Crear categoría del banco', 'QuestionCategory', 201) },
    '/evaluation-design/categories/{id}': { parameters: designId, put: designWrite('Archivar o reactivar categoría', 'CategoryStatus', 200) },
    '/evaluation-design/questions': { post: designWrite('Crear pregunta con audio opcional', 'BankQuestion', 201, 'application/vnd.unicornio.question+json') },
    '/evaluation-design/questions/{id}': { parameters: designId,
      get: { security:[{cookieSession:[]}], responses:{200:{description:'Historial de la pregunta desde la revisión más reciente'},
        404:{description:'Pregunta no encontrada'}} },
      put: designWrite('Guardar una nueva versión de pregunta', 'BankQuestionEdit', 200, 'application/vnd.unicornio.question+json') },
    '/evaluation-design/processes': { post: designWrite('Crear borrador', 'EvaluationProcess', 201) },
    '/evaluation-design/processes/{id}': { parameters: designId, put: designWrite('Actualizar borrador', 'EvaluationProcess', 200) },
    '/evaluation-design/processes/{id}/publish': { parameters: designId, post: designWrite('Aprobar y publicar el proceso', 'ApproveProcess', 200) },
    '/evaluation-design/audio/{id}': { parameters: designId, get: { security: [{ cookieSession: [] }],
      responses: { 200: { description: 'Audio de la pregunta' }, 206: { description: 'Fragmento del audio solicitado' } } } },
    '/auth/login-methods': { get: { responses: { 200: { description: 'Disponibilidad de acceso del personal (oidcEnabled) y código de administración (adminTotpRequired).' } } } },
    '/auth/oidc/start': { get: { responses: { 302: { description: 'Redirección al proveedor de identidad' }, 503: { description: 'Acceso del personal desactivado o sin configurar' } } } },
    '/auth/login': { post: { requestBody: requestBody('Login'), responses: { 200: { description: 'Sesion creada' } } } },
    '/auth/register': { post: { requestBody: requestBody('Register'), responses: { 201: { description: 'Solo demo' }, 404: { description: 'Deshabilitado' } } } },
    '/auth/session': { get: { security: [{ cookieSession: [] }], responses: { 200: { description: 'Sesión activa. En cuentas familiares cada hijo incluye requestSummary con total, pending y accepted.' } } } },
    '/auth/csrf': { get: { responses: { 200: { description: 'Token CSRF sincronizado' } } } },
    '/auth/activity': { post: { security: [{ cookieSession: [], csrfToken: [] }], responses: { 204: { description: 'Actividad de la sesión registrada' }, 401: { description: 'Sesión caducada' } } } },
    '/auth/change-password': { post: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('ChangePassword'), responses: { 200: { description: 'Sesiones revocadas' } } } },
    '/invitations/activate': { post: { security: [{ csrfToken: [] }], requestBody: requestBody('Activation'),
      responses: { 201: { description: 'Contraseña creada para la ficha invitada' }, 410: { description: 'Enlace no utilizable' } } } },
    '/invitations': { post: {
      description: 'Para activar un alumno importado, indica studentUserId, centerId y groupId de la ficha actual. Sin studentUserId se crea una ficha nueva. Para activar una familia existente, administración indica el correo de la ficha y el studentUserId de un hijo vinculado.',
      security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('InvitationCreate'),
      responses: { 201: { description: 'Invitación de un uso' }, 404: { description: 'Ficha o asignación no disponible' } },
    } },
    '/invitations/{token}/accept': { post: { requestBody: requestBody('InvitationAccept'), responses: { 201: { description: 'Cuenta creada o activada. La activación conserva el nombre y los vínculos de la ficha.' }, 410: { description: 'Token no utilizable' } } } },
    '/users/me/profile': { patch: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('OwnProfile'), responses: { 200: { description: 'Perfil seguro actualizado' } } } },
    '/questionnaire-campaigns': { post: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('CampaignCreate'), responses: { 201: { description: 'Campana creada' } } } },
    '/questionnaire-attempts/{attemptId}/answers': { put: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('Answer'), responses: { 200: { description: 'Respuesta cifrada guardada' } } } },
    '/me/pending-alerts': { get: { security: [{ cookieSession: [] }], responses: { 200: { description: 'Siguiente alerta pendiente de confirmación, sin datos personales' } } } },
    '/questionnaire-alerts/{alertId}/detail': { parameters: [{ name: 'alertId', in: 'path', required: true, schema: { type: 'string' } }],
      get: { security: [{ cookieSession: [] }], responses: { 200: { description: 'Consulta auditada del intento asociado a la alerta' }, 404: { description: 'Alerta no disponible' } } } },
    '/questionnaire-alerts/{alertId}/acknowledge': { parameters: [{ name: 'alertId', in: 'path', required: true, schema: { type: 'string' } }],
      post: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('AlertReceipt'), responses: { 200: { description: 'Recepción confirmada' }, 404: { description: 'Asignación no vigente' } } } },
    '/questionnaire-alerts/{alertId}/resolve': { post: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('AlertResolution'), responses: { 200: { description: 'Alerta resuelta' } } } },
    '/questionnaire-alerts/{alertId}/transfer': { post: { security: [{ cookieSession: [], csrfToken: [] }], requestBody: requestBody('AlertTransfer'), responses: { 200: { description: 'Propiedad transferida' } } } },
  },
});

module.exports = { openApiDocument, jsonSchema };
