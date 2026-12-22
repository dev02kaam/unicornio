const {
  getAllUsers,
  findUserById,
  updateUser,
  updateOwnCompanion,
  deleteUser,
  createUser,
  updateOwnProfile,
} = require('../services/users.service');
const { database } = require('../config/database');
const { env } = require('../config/env');
const { saveAdminUser, disableAdminUser, addActivationOptions } = require('../repositories/admin-users.repository');
const { sanitizeUser } = require('../models/user.model');
const { sendSuccess } = require('../utils/response');
const { AppError } = require('../utils/errors');

async function listUsersController(_req, res, next) {
  try {
    const users = getAllUsers();
    const production = env.appProfile === 'production';
    return sendSuccess(res, {
      users: production ? await addActivationOptions(users) : users,
      allowRoleChanges: !production,
      allowGroupAssignment: production,
    }, 'Listado de usuarios.');
  } catch (error) {
    return next(error);
  }
}

async function createUserController(req, res, next) {
  try {
    const production = env.appProfile === 'production';
    const user = production ? await saveAdminUser(req.auth.sub, null, req.body) : await createUser(req.body);
    if (!production) await database.flush();
    return sendSuccess(res, { user }, 'Usuario creado correctamente.', 201);
  } catch (error) {
    return next(error);
  }
}

function getUserByIdController(req, res, next) {
  try {
    const user = findUserById(req.params.id);
    if (!user) {
      throw new AppError('Usuario no encontrado.', 404);
    }

    if (req.user.role !== 'ADMIN' && req.user.id !== user.id) {
      throw new AppError('Usuario no encontrado.', 404);
    }

    return sendSuccess(res, { user: sanitizeUser(user, { includeFamilyLinks: req.user.role === 'ADMIN' || req.user.id === user.id }) }, 'Usuario encontrado.');
  } catch (error) {
    return next(error);
  }
}

async function updateOwnProfileController(req, res, next) {
  try {
    const user = await updateOwnProfile(req.user, req.auth, req.body);
    await database.flush();
    req.log?.info({ event: 'OWN_PROFILE_UPDATED', userId: req.user.id }, 'own profile updated');
    return sendSuccess(res, { user }, 'Perfil actualizado correctamente.');
  } catch (error) {
    return next(error);
  }
}

async function updateUserController(req, res, next) {
  try {
    if (req.user.role !== 'ADMIN') {
      throw new AppError('No autorizado para modificar este usuario.', 403);
    }

    const production = env.appProfile === 'production';
    const user = production ? await saveAdminUser(req.auth.sub, req.params.id, req.body)
      : await updateUser(req.params.id, req.body, { canUpdateRole: true });
    if (!production) await database.flush();
    return sendSuccess(res, { user }, 'Usuario actualizado correctamente.');
  } catch (error) {
    return next(error);
  }
}

async function deleteUserController(req, res, next) {
  try {
    if (req.user.role !== 'ADMIN') {
      throw new AppError('No autorizado.', 403);
    }

    if (env.appProfile === 'production') {
      const user = await disableAdminUser(req.auth.sub, req.params.id);
      return sendSuccess(res, { user }, 'Usuario desactivado correctamente.');
    }
    const user = deleteUser(req.params.id);
    await database.flush();
    return sendSuccess(res, { user }, 'Usuario eliminado correctamente.');
  } catch (error) {
    return next(error);
  }
}

async function updateOwnCompanionController(req, res, next) {
  try {
    const user = await updateOwnCompanion(req.user, req.auth, req.body.unicornGender);
    await database.flush();
    return sendSuccess(res, { user }, 'Compañero actualizado correctamente.');
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createUserController,
  listUsersController,
  getUserByIdController,
  updateUserController,
  updateOwnCompanionController,
  updateOwnProfileController,
  deleteUserController,
};
