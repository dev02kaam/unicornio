async function readFamilyEvaluationPermission(studentId) {
  const { data } = await apiRequest('/enrollment/students/' + encodeURIComponent(studentId) + '/evaluation-permission');
  return formatFamilyPermission(data);
}

async function readFamilyEvaluationPermissions() {
  const { data } = await apiRequest('/enrollment/family/evaluation-permissions', { signal: AbortSignal.timeout?.(4500) });
  return new Map(data.map((row) => [row.studentId, row]));
}

function formatFamilyPermission(data) {
  const badges = {
    ACCEPTED: ['Autorizado', 'table-badge consent-badge--success'],
    PENDING: ['Pendiente de verificar', 'table-badge'],
    REVOKED: ['Revocado', 'table-badge consent-badge--danger'],
  };
  if (!Object.hasOwn(badges, data.status)) throw new Error('Estado de autorización desconocido.');
  const [label, badgeClass] = badges[data.status];
  return { ...data, centerLabel: data.centerName || 'Sin centro activo asignado', label, badgeClass };
}
