const { isDeepStrictEqual } = require('node:util');
const { questionnaireVersions } = require('./catalog');
const { loadQuestionAudio } = require('./audio');
const manifest = require('./specific-audio.json');

const codes = {
  'depressive-mood': 'DEP',
  'anxiety-distress': 'ANS',
  'anger-regulation': 'IRA',
  'disruptive-behavior': 'DIS',
  'self-concept': 'AUT',
  'emotional-safety': 'SUI',
  'bullying-cyberbullying': 'ACO',
};

// Keep the reviewed questionnaire definitions and their source hashes unchanged.
const byQuestion = new Map();
const byAudio = new Map();
for (const definition of questionnaireVersions) {
  const stage = definition.ageMax <= 12 ? 'PRI' : 'SEC';
  for (const { number, text } of definition.questions) {
    const code = ['ESP', stage, codes[definition.familyKey], String(number).padStart(3, '0')].join('_');
    const voices = manifest[code];
    if (!voices) throw new Error('Faltan las voces de ' + code);
    byQuestion.set(definition.id + '-q' + number, { code, text, voices });
    for (const id of Object.values(voices)) byAudio.set(id, { definitionId: definition.id, number, text });
  }
}

function specificAudio(definitionId, question) {
  const asset = byQuestion.get(definitionId + '-q' + question.number);
  return asset?.text === question.text ? asset : null;
}

function isCatalogAudioRevision(question) {
  const asset = byQuestion.get(question.bankId);
  if (!asset) return false;
  if (question.revision === 2) return !question.audioId && !question.voices;
  return question.revision === 3 && question.audioId === Object.values(asset.voices)[0]
    && isDeepStrictEqual(question.voices, asset.voices);
}

// CUESTIONARIOS UNICORNIO, acoso, sección 9. Only these two prompts have recordings.
const conditionalRows = [
  ['ESP_PRI_ACO_COND_VICT_001', '¿Desde cuándo ocurre?'],
  ['ESP_PRI_ACO_COND_VICT_002', '¿Quién o quiénes participan?'],
].map(([id, text]) => ({
  id, revision: 1, audioId: manifest[id].nico,
  content: {
    kind: 'CONDITIONAL', category: 'Acoso y ciberacoso · Victimización condicional',
    stage: 'PRIMARY', ageMin: 9, ageMax: 12, text, voices: manifest[id], options: [],
  },
}));

async function loadSpecificAudio(client) {
  await loadQuestionAudio(client, 'specific-audio', manifest);
}

module.exports = {
  loadSpecificAudio, specificAudio, conditionalRows, isCatalogAudioRevision,
  specificCode: (id) => byQuestion.get(id)?.code,
  specificAudioSource: (id) => byAudio.get(id),
};
