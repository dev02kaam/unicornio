const { loadQuestionAudio } = require('./audio');
const groups = require('./general-questions.json');

const questions = groups.flatMap(({ category, stage, ageMin, ageMax, questions }) =>
  questions.map(({ id, text, options, audio }) => ({
    id,
    revision: 1,
    audioId: Object.values(audio)[0],
    content: {
      kind: 'GENERAL', category, stage, ageMin, ageMax, text, voices: audio,
      options: options.map((label, index) => ({ value: 'OPTION_' + (index + 1), label, points: null, alert: null })),
    },
  })));
const ids = new Set(questions.map((q) => q.id));

async function loadGeneralBankRows(client) {
  await loadQuestionAudio(client, 'general-audio', Object.fromEntries(questions.map((q) => [q.id, q.content.voices])));
  return questions;
}

module.exports = { loadGeneralBankRows, isGeneralQuestionId: (id) => ids.has(id) };
