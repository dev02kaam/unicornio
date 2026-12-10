function sanitizeUser(user, { includePreferences = false, includeFamilyLinks = false } = {}) {
  if (!user) {
    return null;
  }

  const { passwordHash, unicornGender, linkedStudentIds, familyRelationships, ...publicUser } = user;
  if ((includeFamilyLinks || includePreferences) && user.role === 'FAMILY') publicUser.familyRelationships = familyRelationships || [];
  if (user.role === 'FAMILY' && !includeFamilyLinks && !includePreferences) delete publicUser.linkedStudentId;
  if (includeFamilyLinks && user.role === 'FAMILY') publicUser.linkedStudentIds = familyStudentIds(user);
  return includePreferences
    ? { ...publicUser, ...(linkedStudentIds ? { linkedStudentIds } : {}), unicornGender: unicornGender ?? null }
    : publicUser;
}

function createUserModel(input) {
  return {
    id: input.id,
    name: input.name,
    email: input.email,
    passwordHash: input.passwordHash,
    role: input.role,
    isActive: input.isActive ?? true,
    schoolId: input.schoolId ?? null,
    groupId: input.groupId ?? null,
    linkedStudentId: input.linkedStudentId ?? null,
    ...(input.linkedStudentIds ? { linkedStudentIds: input.linkedStudentIds } : {}),
    ...(input.familyRelationships ? { familyRelationships: input.familyRelationships } : {}),
    birthDate: input.birthDate ?? null,
    ageRange: input.ageRange ?? null,
    unicornGender: input.unicornGender ?? null,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
}

function familyStudentIds(user) {
  return [...new Set([user?.linkedStudentId, ...(user?.linkedStudentIds || [])].filter(Boolean))];
}

function editedFamilyStudentIds(input, previous = []) {
  if (input.linkedStudentIds !== undefined) return [...new Set(input.linkedStudentIds)];
  if (input.linkedStudentId !== undefined) return [...new Set([input.linkedStudentId, ...previous.slice(1)].filter(Boolean))];
  return previous;
}

function familyLinksMatch(previous, expected) {
  return expected === undefined || (previous.length === expected.length && previous.every((id) => expected.includes(id)));
}

module.exports = { sanitizeUser, createUserModel, familyStudentIds, editedFamilyStudentIds, familyLinksMatch };
