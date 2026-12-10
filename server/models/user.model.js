function sanitizeUser(user, { includePreferences = false } = {}) {
  if (!user) {
    return null;
  }

  const { passwordHash, unicornGender, linkedStudentIds, ...publicUser } = user;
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

module.exports = { sanitizeUser, createUserModel, familyStudentIds };
