const { database } = require('../config/database');
const { sanitizeUser, familyStudentIds } = require('../models/user.model');
const { CONSENT_STATUSES } = require('./constants');

function getUsers() {
  return database.getUsers() || [];
}

function findStudentById(studentId) {
  return getUsers().find((user) => user.id === String(studentId) && String(user.role || '').toUpperCase() === 'STUDENT') || null;
}

function familyHasStudent(family, studentId) {
  return Boolean(studentId) && familyStudentIds(family).includes(studentId);
}

function findFamilyForStudent(studentId) {
  return getUsers().find((user) => (
    user.isActive
    && String(user.role || '').toUpperCase() === 'FAMILY'
    && familyHasStudent(user, studentId)
  )) || null;
}

function isAdmin(user) {
  return String(user?.role || '').toUpperCase() === 'ADMIN';
}

function isSchool(user) {
  return String(user?.role || '').toUpperCase() === 'SCHOOL';
}

function isProfessional(user) {
  return String(user?.role || '').toUpperCase() === 'PROFESSIONAL';
}

function isFamily(user) {
  return String(user?.role || '').toUpperCase() === 'FAMILY';
}

function isStudent(user) {
  return String(user?.role || '').toUpperCase() === 'STUDENT';
}

function hasActiveCenterAssignment(userId, centerId) {
  return (database.getCollection('userCenterAssignments') || []).some((assignment) => (
    assignment.isActive
    && assignment.userId === String(userId)
    && assignment.centerId === String(centerId)
  ));
}

function sharesActiveGroup(userId, studentId, centerId = null) {
  const assignments = database.getCollection('userGroupAssignments') || [];
  const centerGroups = centerId && new Set(database.getCollection('groups')
    .filter((g) => g.centerId === centerId).map((g) => g.id));
  const userGroupIds = new Set(assignments
    .filter((assignment) => assignment.isActive && assignment.userId === String(userId)
      && (!centerGroups || centerGroups.has(assignment.groupId)))
    .map((assignment) => assignment.groupId));

  return assignments.some((assignment) => (
    assignment.isActive
    && assignment.userId === String(studentId)
    && userGroupIds.has(assignment.groupId)
  ));
}

function canViewConsent(user, consent) {
  if (!user || !consent) {
    return false;
  }

  if (isAdmin(user)) {
    return true;
  }

  if (isFamily(user)) {
    return consent.familyUserId === user.id && familyHasStudent(user, consent.studentId);
  }

  if (isStudent(user) && consent.studentId === user.id) {
    return true;
  }

  if (isSchool(user)) {
    return hasActiveCenterAssignment(user.id, consent.centerId);
  }

  if (['TEACHER', 'PROFESSIONAL'].includes(String(user.role || '').toUpperCase())) {
    return sharesActiveGroup(user.id, consent.studentId, consent.centerId);
  }

  return false;
}

function canManageConsentRequest(user, studentId, centerId) {
  if (!user || !studentId || !centerId) {
    return false;
  }

  if (isAdmin(user)) {
    return true;
  }

  if (isSchool(user)) {
    return hasActiveCenterAssignment(user.id, centerId);
  }

  return false;
}

function canFamilyActOnConsent(user, consent) {
  if (!isFamily(user) || !consent) {
    return false;
  }

  return consent.familyUserId === user.id && familyHasStudent(user,consent.studentId);
}

function canViewStudentConsentStatus(user, studentId) {
  if (!user || !studentId) {
    return false;
  }

  if (isAdmin(user)) {
    return true;
  }

  const student = findStudentById(studentId);
  if (!student) {
    return false;
  }

  if (isStudent(user) && user.id === student.id) {
    return true;
  }

  if (isFamily(user) && familyHasStudent(user,student.id)) {
    return true;
  }

  if (isSchool(user)) {
    return (database.getCollection('userCenterAssignments') || []).some((assignment) => (
      assignment.isActive
      && assignment.userId === student.id
      && hasActiveCenterAssignment(user.id, assignment.centerId)
    ));
  }

  if (isProfessional(user)) {
    return sharesActiveGroup(user.id, student.id);
  }

  return false;
}

function canManageLegalTextVersions(user) {
  return isAdmin(user);
}

function getConsentStatusLabel(status) {
  return {
    [CONSENT_STATUSES.PENDING]: 'Pendiente',
    [CONSENT_STATUSES.ACCEPTED]: 'Aceptado',
    [CONSENT_STATUSES.REJECTED]: 'Rechazado',
    [CONSENT_STATUSES.REVOKED]: 'Revocado',
    [CONSENT_STATUSES.EXPIRED]: 'Caducado',
  }[status] || status;
}

function safeUser(user) {
  return user ? sanitizeUser(user) : null;
}

module.exports = {
  familyHasStudent,
  findStudentById,
  findFamilyForStudent,
  canViewConsent,
  canManageConsentRequest,
  canFamilyActOnConsent,
  canViewStudentConsentStatus,
  canManageLegalTextVersions,
  getConsentStatusLabel,
  safeUser,
};
