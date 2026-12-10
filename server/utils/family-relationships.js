const { AppError } = require('./errors');

const relationshipTypes = ['Padre', 'Madre', 'Tutor/a legal'];

function storedRelationship(value) {
  return relationshipTypes.includes(value) ? value : null;
}

function relationshipFor(family, studentId) {
  return storedRelationship(family?.familyRelationships?.find((r) => r.studentId === studentId)?.relationship);
}

function csvRelationship(value) {
  const text = (value || '').trim().toLocaleLowerCase('es');
  if (!text) return null;
  if (['tutor legal', 'tutora legal', 'tutor/a legal'].includes(text)) return 'Tutor/a legal';
  const type = relationshipTypes.find((label) => label.toLocaleLowerCase('es') === text);
  if (!type) throw new AppError('Parentesco no válido. Usa padre, madre o tutor/a legal.', 400);
  return type;
}

// Missing entries preserve the current label. An explicit null clears it.
function editRelationships(selected, previous = [], edits = []) {
  const labels = new Map(previous.map((r) => [r.studentId, storedRelationship(r.relationship)]));
  const seen = new Set();
  for (const {studentId, relationship, previousRelationship} of edits) {
    if (!selected.includes(studentId) || seen.has(studentId) || (relationship !== null && !relationshipTypes.includes(relationship))) {
      throw new AppError('Revisa el parentesco de los alumnos seleccionados.', 400);
    }
    if (previousRelationship !== undefined && (labels.get(studentId) || null) !== previousRelationship) {
      throw new AppError('El parentesco ha cambiado. Actualiza la ficha antes de guardar.', 409);
    }
    seen.add(studentId);
    labels.set(studentId, relationship);
  }
  return selected.filter((id) => labels.get(id)).map((studentId) => ({ studentId, relationship: labels.get(studentId) }));
}

module.exports = { relationshipTypes, relationshipFor, storedRelationship, csvRelationship, editRelationships };
