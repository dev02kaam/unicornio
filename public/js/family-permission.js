async function readFamilyEvaluationPermission(studentId) {
  const { data } = await apiRequest('/enrollment/students/' + encodeURIComponent(studentId) + '/evaluation-permission');
  const badges = {
    ACCEPTED: ['Autorizado', 'table-badge consent-badge--success'],
    PENDING: ['Pendiente de verificar', 'table-badge'],
    REVOKED: ['Revocado', 'table-badge consent-badge--danger'],
  };
  if (!Object.hasOwn(badges, data.status)) throw new Error('Estado de autorización desconocido.');
  const [label, badgeClass] = badges[data.status];
  return { ...data, centerLabel: data.centerName || 'Sin centro activo asignado', label, badgeClass };
}
