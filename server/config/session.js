const session = require('express-session');
const connectPgSimple = require('connect-pg-simple');
const { AppError } = require('../utils/errors');

function getSessionCookieName(config) {
  return config.appProfile === 'production'
    ? '__Host-unicornio_session'
    : 'unicornio_session';
}

function createPostgresSessionStore(pool) {
  if (!pool) throw new Error('El store de sesiones requiere un pool PostgreSQL inicializado.');
  const PgStore = connectPgSimple(session);
  return new PgStore({
    pool,
    tableName: 'unicornio_sessions',
    createTableIfMissing: false,
    pruneSessionInterval: false,
  });
}

function createSessionMiddleware({ config, store } = {}) {
  if (!store && config.appProfile === 'production') {
    throw new Error('MemoryStore no esta permitido en production.');
  }

  return session({
    name: getSessionCookieName(config),
    secret: config.sessionSecret,
    store: store || new session.MemoryStore(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    unset: 'destroy',
    cookie: {
      httpOnly: true,
      secure: config.sessionCookieSecure,
      sameSite: 'lax',
      path: '/',
      maxAge: config.sessionIdleMinutes * 60 * 1000,
    },
  });
}

function enforceSessionLifetime(config) {
  const absoluteLifetimeMs = config.sessionAbsoluteHours * 60 * 60 * 1000;
  const idleLifetimeMs = config.sessionIdleMinutes * 60 * 1000;

  return (req, res, next) => {
    const now = Date.now();
    // Both endpoints report the server's deadline. Reading it never renews activity.
    if (['/api/auth/session', '/api/auth/activity'].includes(req.path)) {
      res.locals.setSessionDeadline = () => {
        const deadline = Math.min(req.session.createdAt + absoluteLifetimeMs, req.session.lastActivityAt + idleLifetimeMs);
        res.set('X-Session-Remaining-Ms', String(Math.max(0, deadline - Date.now())));
      };
    }
    if (!req.session.userId && !req.session.classroomDevice) return next();
    const createdAt = Number(req.session.createdAt || now);
    // Older sessions only have their last rolling cookie expiry.
    const previousActivity = Number(new Date(req.session.cookie.expires)) - idleLifetimeMs;
    const lastActivity = req.session.lastActivityAt || Math.max(createdAt, previousActivity || 0);
    if (now - createdAt >= absoluteLifetimeMs || (req.session.userId && now - lastActivity >= idleLifetimeMs)) {
      return req.session.regenerate((error) => {
        if (error) return next(error);
        const publicAuth = ['/api/auth/login', '/api/auth/csrf', '/api/auth/register', '/api/auth/oidc/start', '/api/auth/oidc/callback'];
        if (req.path.startsWith('/api/') && !publicAuth.includes(req.path)) {
          return next(new AppError('La sesión ha caducado.', 401));
        }
        return next();
      });
    }
    req.session.createdAt = createdAt;
    if (req.session.userId) req.session.lastActivityAt = lastActivity;
    return next();
  };
}

module.exports = {
  createSessionMiddleware,
  createPostgresSessionStore,
  enforceSessionLifetime,
  getSessionCookieName,
};
